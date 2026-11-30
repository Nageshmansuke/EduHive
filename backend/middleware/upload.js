import multer from 'multer';
import path from 'path';
import { fileURLToPath } from 'url';
import fs from 'fs';
import Content from '../models/Content.js';
import Course from '../models/Course.js';
import Enrollment from '../models/Enrollment.js';
import StudyNote from '../models/StudyNote.js';
import FileAttachment from '../models/FileAttachment.js';
import WhiteboardSession from '../models/WhiteboardSession.js';
import User from '../models/User.js';
import { canViewNote } from '../services/accessService.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export const getUploadsDir = (isVercel = Boolean(process.env.VERCEL)) =>
  isVercel
    ? path.join('/tmp', 'eduhive-uploads')
    : path.join(__dirname, '../uploads');

export const uploadsDir = getUploadsDir();
export const snapshotsDir = path.join(uploadsDir, 'snapshots');
if (!fs.existsSync(uploadsDir)) {
  fs.mkdirSync(uploadsDir, { recursive: true });
}

['videos', 'pdfs', 'markdown', 'attachments', 'avatars', 'snapshots'].forEach(dir => {
  const fullPath = path.join(uploadsDir, dir);
  if (!fs.existsSync(fullPath)) {
    fs.mkdirSync(fullPath, { recursive: true });
  }
});

// Browsers/OSes are inconsistent about the MIME type reported for markdown
// files (often `text/plain` or even `application/octet-stream`), so folder
// routing considers the file extension too instead of trusting mimetype
// alone - this is what previously misfiled markdown/text uploads into the
// `videos/` directory.
const resolveFolder = (file) => {
  const ext = path.extname(file.originalname).toLowerCase();
  if (file.mimetype === 'application/pdf' || ext === '.pdf') return 'pdfs';
  if (file.mimetype === 'text/markdown' || ext === '.md' || ext === '.markdown') return 'markdown';
  if (file.mimetype === 'text/plain' && ext !== '.md' && ext !== '.markdown') return 'markdown';
  return 'videos';
};

// Strips directory components and any character that isn't safe in a URL
// path segment, preventing path traversal / injection via originalname
// (e.g. "../../evil.sh" or names containing control characters).
const sanitizeFilename = (originalname) => {
  const base = path.basename(originalname);
  return base.replace(/[^a-zA-Z0-9._-]/g, '_').slice(-150) || 'file';
};

const storage = multer.diskStorage({
  destination: (req, file, cb) => {
    const folder = resolveFolder(file);
    file.uploadFolder = folder;
    cb(null, path.join(uploadsDir, folder));
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, `${uniqueSuffix}-${sanitizeFilename(file.originalname)}`);
  }
});

const fileFilter = (req, file, cb) => {
  const allowedTypes = [
    'video/mp4',
    'video/webm',
    'application/pdf',
    'text/markdown',
    'text/plain'
  ];
  const ext = path.extname(file.originalname).toLowerCase();
  const allowedExtensions = ['.mp4', '.webm', '.pdf', '.md', '.markdown', '.txt'];

  if (allowedTypes.includes(file.mimetype) || allowedExtensions.includes(ext)) {
    cb(null, true);
  } else {
    const error = new Error('Invalid file type. Only mp4, webm, pdf, and markdown/text files are allowed.');
    error.status = 400;
    cb(error);
  }
};

export const upload = multer({
  storage,
  fileFilter,
  limits: {
    fileSize: 100 * 1024 * 1024
  }
});

const avatarStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    cb(null, path.join(uploadsDir, 'avatars'));
  },
  filename: (req, file, cb) => {
    const uniqueSuffix = Date.now() + '-' + Math.round(Math.random() * 1E9);
    cb(null, `avatar-${uniqueSuffix}-${sanitizeFilename(file.originalname)}`);
  }
});

const avatarFilter = (req, file, cb) => {
  const allowedMimes = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];
  const ext = path.extname(file.originalname).toLowerCase();
  const allowedExts = ['.jpg', '.jpeg', '.png', '.webp', '.gif'];
  if (allowedMimes.includes(file.mimetype) || allowedExts.includes(ext)) {
    cb(null, true);
  } else {
    const error = new Error('Invalid image type. Only JPG, PNG, WebP, and GIF images are allowed.');
    error.status = 400;
    cb(error);
  }
};

export const avatarUpload = multer({
  storage: avatarStorage,
  fileFilter: avatarFilter,
  limits: {
    fileSize: 5 * 1024 * 1024
  }
});

// Builds the public `/uploads/...` URL for a file multer just saved,
// derived from its actual location on disk so it can never drift from the
// folder-routing logic above.
export const getPublicFileUrl = (file) => {
  const relative = path.relative(uploadsDir, file.path).split(path.sep).join('/');
  return `/uploads/${relative}`;
};

export const isPathInsideUploads = (targetPath, baseUploadsDir = uploadsDir) => {
  if (!targetPath || typeof targetPath !== 'string' || targetPath.includes('\0')) {
    return false;
  }
  const baseDir = path.resolve(baseUploadsDir);
  const resolved = path.resolve(targetPath);
  return resolved.startsWith(baseDir + path.sep);
};

// Inverse of getPublicFileUrl - resolves a stored `/uploads/...` URL back to
// an absolute path on disk so callers can unlink the file on delete, while
// guarding against path traversal (e.g. a corrupted/crafted URL containing
// ".." or encoded "%2e%2e") escaping the uploads directory.
export const resolveUploadPath = (fileUrl, baseUploadsDir = uploadsDir) => {
  if (!fileUrl || typeof fileUrl !== 'string' || !fileUrl.startsWith('/uploads/') || fileUrl.includes('\0')) {
    return null;
  }
  let decoded;
  try {
    decoded = decodeURIComponent(fileUrl);
  } catch {
    return null;
  }
  if (!decoded.startsWith('/uploads/') || decoded.includes('\0')) {
    return null;
  }
  const relative = decoded.slice('/uploads/'.length);
  if (!relative) return null;
  const baseDir = path.resolve(baseUploadsDir);
  const resolved = path.resolve(baseDir, relative);
  if (!resolved.startsWith(baseDir + path.sep)) return null;
  return resolved;
};

export const isUploadReferenced = async (fileUrl, { excludeUserId } = {}) => {
  if (!fileUrl || typeof fileUrl !== 'string' || !fileUrl.startsWith('/uploads/')) {
    return false;
  }
  const userQuery = excludeUserId
    ? { picture: fileUrl, user_id: { $ne: excludeUserId } }
    : { picture: fileUrl };

  const [userRef, contentRef, noteRef, attachmentRef, whiteboardRef] = await Promise.all([
    User.exists(userQuery),
    Content.exists({ file_url: fileUrl }),
    StudyNote.exists({ file_url: fileUrl }),
    FileAttachment.exists({ file_url: fileUrl }),
    WhiteboardSession.exists({ snapshot_url: fileUrl })
  ]);

  return Boolean(userRef || contentRef || noteRef || attachmentRef || whiteboardRef);
};

export const unlinkUploadIfUnused = async (fileUrl, opts = {}) => {
  if (!fileUrl) return { deleted: false, reason: 'empty' };
  const resolvedPath = resolveUploadPath(fileUrl, opts.baseUploadsDir);
  if (!resolvedPath) return { deleted: false, reason: 'invalid_path' };

  const referenced = await isUploadReferenced(fileUrl, opts);
  if (referenced) {
    return { deleted: false, reason: 'referenced' };
  }

  try {
    await fs.promises.unlink(resolvedPath);
    return { deleted: true, path: resolvedPath };
  } catch (err) {
    if (err.code === 'ENOENT') {
      return { deleted: false, reason: 'missing' };
    }
    console.error('Failed to remove file:', resolvedPath, err.message);
    return { deleted: false, reason: 'error' };
  }
};

export const serveProtectedUpload = async (req, res) => {
  try {
    let decodedPath;
    try {
      decodedPath = decodeURIComponent(req.path);
    } catch {
      return res.status(400).json({ error: 'Invalid file path' });
    }

    const resolvedPath = resolveUploadPath(decodedPath);
    if (!resolvedPath) {
      return res.status(400).json({ error: 'Invalid file path' });
    }

    let authorized = false;

    if (decodedPath.startsWith('/uploads/snapshots/')) {
      const session = await WhiteboardSession.findOne({ snapshot_url: decodedPath }, { _id: 0, created_by: 1, 'participants.user_id': 1 });
      if (!session) return res.status(404).json({ error: 'File not found' });
      authorized =
        req.user.role === 'ADMIN' ||
        session.created_by === req.user.user_id ||
        session.participants.some((p) => p.user_id === req.user.user_id);
    } else {
      const content = await Content.findOne({ file_url: decodedPath }, { _id: 0, course_id: 1, uploaded_by: 1, status: 1 });
      if (content) {
        const course = await Course.findOne({ course_id: content.course_id }, { _id: 0, course_id: 1, instructor_id: 1, status: 1 });
        if (!course) return res.status(404).json({ error: 'File not found' });

        if (
          req.user.role === 'ADMIN' ||
          course.instructor_id === req.user.user_id ||
          content.uploaded_by === req.user.user_id
        ) {
          authorized = true;
        } else if (course.status === 'APPROVED' && content.status === 'APPROVED') {
          if (req.user.role === 'STUDENT') {
            const enrollment = await Enrollment.findOne({
              course_id: course.course_id,
              user_id: req.user.user_id
            }, { _id: 1 });
            authorized = !!enrollment;
          } else {
            authorized = true;
          }
        }
      } else {
        const note = await StudyNote.findOne({ file_url: decodedPath }, { _id: 0, note_id: 1, user_id: 1, is_public: 1 });
        if (note) {
          authorized = await canViewNote(note, req.user);
        } else {
          const attachment = await FileAttachment.findOne({ file_url: decodedPath }, { _id: 0, note_id: 1 });
          if (!attachment) return res.status(404).json({ error: 'File not found' });
          const parentNote = await StudyNote.findOne({ note_id: attachment.note_id }, { _id: 0, note_id: 1, user_id: 1, is_public: 1 });
          if (!parentNote) return res.status(404).json({ error: 'File not found' });
          authorized = await canViewNote(parentNote, req.user);
        }
      }
    }

    if (!authorized) {
      return res.status(403).json({ error: 'Access denied' });
    }

    if (!fs.existsSync(resolvedPath)) {
      return res.status(404).json({ error: 'File not found' });
    }

    return res.sendFile(resolvedPath);
  } catch (error) {
    console.error('Protected upload error:', error);
    return res.status(500).json({ error: 'Failed to serve file' });
  }
};
