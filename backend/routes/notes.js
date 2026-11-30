import express from 'express';
import fs from 'fs';
import StudyNote from '../models/StudyNote.js';
import NoteCollaboration from '../models/NoteCollaboration.js';
import FileAttachment from '../models/FileAttachment.js';
import User from '../models/User.js';
import { verifyToken } from '../middleware/auth.js';
import { uploadLimiter } from '../middleware/rateLimiters.js';
import { validate } from '../middleware/validate.js';
import { paginationQuerySchema, createNoteBodySchema } from '../schemas/validation.js';
import { upload, getPublicFileUrl, unlinkUploadIfUnused } from '../middleware/upload.js';
import { trackNoteCreated } from '../utils/gamification.js';
import { deleteNoteCascade } from '../utils/cascadeDelete.js';
import { parsePagination, applyPaginationHeaders, slicePaginatedDocs } from '../utils/pagination.js';
import { canViewNote } from '../services/accessService.js';

const router = express.Router();

router.get('/', verifyToken, validate({ query: paginationQuerySchema }), async (req, res, next) => {
  try {
    const { course_id, user_id, public_only } = req.query;
    const query = {};

    if (course_id) query.course_id = course_id;

    if (public_only === 'true') {
      query.is_public = true;
    } else if (user_id) {
      // `?user_id=` was previously trusted outright, letting any caller list
      // another user's *private* notes just by passing their id. Only the
      // owner (or an admin) may see the private ones; everyone else gets
      // that user's public notes only.
      query.user_id = user_id;
      if (user_id !== req.user.user_id && req.user.role !== 'ADMIN') {
        query.is_public = true;
      }
    } else {
      query.$or = [
        { user_id: req.user.user_id },
        { is_public: true }
      ];
    }

    const { page, limit, skip } = parsePagination(req.query);
    const docs = await StudyNote.find(query, { _id: 0, file_path: 0 })
      .sort({ updated_at: -1 })
      .skip(skip)
      .limit(limit + 1);
    const { items: notes, hasMore } = slicePaginatedDocs(docs, limit);
    applyPaginationHeaders(res, { page, limit, hasMore });
    return res.status(200).json(notes);
  } catch (error) {
    return next(error);
  }
});

// IMPORTANT: this must be registered before `GET /:note_id` - Express
// matches routes in declaration order, so with `/:note_id` first, a request
// to `/shared/with-me` would match it with note_id="shared" and 404. This
// previously made the entire "Shared with me" tab in the UI non-functional.
router.get('/shared/with-me', verifyToken, async (req, res, next) => {
  try {
    const collaborations = await NoteCollaboration.find(
      { shared_with: req.user.user_id },
      { _id: 0 }
    ).sort({ created_at: -1 }).limit(100);

    const noteIds = collaborations.map(c => c.note_id);
    const notes = await StudyNote.find({ note_id: { $in: noteIds } }, { _id: 0, file_path: 0 });

    const result = collaborations.map(collab => {
      const note = notes.find(n => n.note_id === collab.note_id);
      return { ...collab, note };
    }).filter(item => item.note);

    return res.status(200).json(result);
  } catch (error) {
    return next(error);
  }
});

router.get('/:note_id', verifyToken, async (req, res, next) => {
  try {
    const note = await StudyNote.findOne({ note_id: req.params.note_id }, { _id: 0, file_path: 0 });
    if (!note) return res.status(404).json({ error: 'Note not found' });
    if (!(await canViewNote(note, req.user))) {
      return res.status(403).json({ error: 'Access denied' });
    }
    return res.status(200).json(note);
  } catch (error) {
    return next(error);
  }
});

router.post('/', verifyToken, validate({ body: createNoteBodySchema }), async (req, res, next) => {
  try {
    const { title, content, course_id, tags, is_public } = req.body;
    if (!title) return res.status(400).json({ error: 'Title is required' });

    const note = new StudyNote({
      user_id: req.user.user_id,
      user_name: req.user.name,
      title,
      content: content || '',
      course_id: course_id || null,
      tags: tags || [],
      is_public: is_public || false,
      file_type: 'TEXT'
    });
    await note.save();
    await trackNoteCreated(req.user.user_id);

    const { _id, file_path, ...saved } = note.toObject();
    return res.status(201).json(saved);
  } catch (error) {
    return next(error);
  }
});

router.post('/upload', verifyToken, uploadLimiter, upload.single('file'), async (req, res, next) => {
  try {
    const { title, course_id, is_public } = req.body;
    if (!title || !req.file) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'Title and file are required' });
    }

    let fileType = 'TEXT';
    if (req.file.mimetype === 'application/pdf') fileType = 'PDF';
    else if (req.file.mimetype === 'text/markdown') fileType = 'MARKDOWN';

    const note = new StudyNote({
      user_id: req.user.user_id,
      user_name: req.user.name,
      title,
      course_id: course_id || null,
      is_public: is_public === 'true',
      file_path: req.file.path,
      file_url: getPublicFileUrl(req.file),
      file_type: fileType
    });
    await note.save();
    await trackNoteCreated(req.user.user_id);

    const { _id, file_path, ...saved } = note.toObject();
    return res.status(201).json(saved);
  } catch (error) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return next(error);
  }
});

router.patch('/:note_id', verifyToken, async (req, res, next) => {
  try {
    const note = await StudyNote.findOne({ note_id: req.params.note_id });
    if (!note) return res.status(404).json({ error: 'Note not found' });
    if (note.user_id !== req.user.user_id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Not authorized' });
    }

    const { title, content, tags, is_public } = req.body;
    if (title) note.title = title;
    if (content !== undefined) note.content = content;
    if (tags) note.tags = tags;
    if (is_public !== undefined) note.is_public = is_public;
    note.updated_at = new Date();
    await note.save();

    const { _id, ...updated } = note.toObject();
    return res.status(200).json(updated);
  } catch (error) {
    return next(error);
  }
});

router.delete('/:note_id', verifyToken, async (req, res, next) => {
  try {
    const note = await StudyNote.findOne({ note_id: req.params.note_id });
    if (!note) return res.status(404).json({ error: 'Note not found' });
    if (note.user_id !== req.user.user_id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Not authorized' });
    }
    const { removed_attachments } = await deleteNoteCascade(req.params.note_id);
    return res.status(200).json({ message: 'Note deleted', removed_attachments });
  } catch (error) {
    return next(error);
  }
});

// ===== COLLABORATION ENDPOINTS =====

router.post('/:note_id/share', verifyToken, async (req, res, next) => {
  try {
    const { shared_with, shared_with_name, permission_level } = req.body;
    const note = await StudyNote.findOne({ note_id: req.params.note_id });
    
    if (!note) return res.status(404).json({ error: 'Note not found' });
    if (note.user_id !== req.user.user_id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Not authorized' });
    }
    if (!shared_with || !shared_with_name) {
      return res.status(400).json({ error: 'Shared user ID and name required' });
    }
    if (shared_with === req.user.user_id) {
      return res.status(400).json({ error: 'Cannot share a note with yourself' });
    }

    const targetUser = await User.findOne({ user_id: shared_with }, { _id: 0, user_id: 1 });
    if (!targetUser) {
      return res.status(404).json({ error: 'User not found' });
    }

    const existing = await NoteCollaboration.findOne({
      note_id: req.params.note_id,
      shared_with: shared_with
    });

    if (existing) {
      existing.permission_level = permission_level || 'VIEW';
      existing.updated_at = new Date();
      await existing.save();
      const { _id, ...updatedCollab } = existing.toObject();
      return res.status(200).json(updatedCollab);
    }

    const collab = new NoteCollaboration({
      note_id: req.params.note_id,
      owner_id: req.user.user_id,
      shared_with,
      shared_with_name,
      permission_level: permission_level || 'VIEW'
    });
    await collab.save();
    const { _id, ...savedCollab } = collab.toObject();
    return res.status(201).json(savedCollab);
  } catch (error) {
    return next(error);
  }
});

router.get('/:note_id/collaborators', verifyToken, async (req, res, next) => {
  try {
    const note = await StudyNote.findOne({ note_id: req.params.note_id }, { _id: 0, note_id: 1, user_id: 1, is_public: 1 });
    if (!note) return res.status(404).json({ error: 'Note not found' });

    if (note.user_id !== req.user.user_id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Not authorized' });
    }

    const collaborators = await NoteCollaboration.find(
      { note_id: req.params.note_id },
      { _id: 0 }
    ).sort({ created_at: -1 });

    return res.status(200).json(collaborators);
  } catch (error) {
    return next(error);
  }
});

router.delete('/:note_id/share/:collab_id', verifyToken, async (req, res, next) => {
  try {
    const note = await StudyNote.findOne({ note_id: req.params.note_id }, { _id: 0, note_id: 1, user_id: 1, is_public: 1 });
    if (!note) return res.status(404).json({ error: 'Note not found' });
    
    if (note.user_id !== req.user.user_id && req.user.role !== 'ADMIN') {
      return res.status(403).json({ error: 'Not authorized' });
    }

    await NoteCollaboration.deleteOne({ collaboration_id: req.params.collab_id, note_id: req.params.note_id });
    return res.status(200).json({ message: 'Share removed' });
  } catch (error) {
    return next(error);
  }
});

// ===== FILE ATTACHMENT ENDPOINTS =====

router.post('/:note_id/attachments/upload', verifyToken, uploadLimiter, upload.single('file'), async (req, res, next) => {
  try {
    const { description } = req.body;
    const note = await StudyNote.findOne({ note_id: req.params.note_id }, { _id: 0, note_id: 1, user_id: 1, is_public: 1 });

    if (!note) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(404).json({ error: 'Note not found' });
    }

    // Allow note owner or collaborators with EDIT permission
    const isOwner = note.user_id === req.user.user_id;
    let hasEditAccess = isOwner || req.user.role === 'ADMIN';

    if (!hasEditAccess) {
      const collab = await NoteCollaboration.findOne({
        note_id: req.params.note_id,
        shared_with: req.user.user_id,
        permission_level: { $in: ['EDIT'] }
      }, { _id: 1 });
      hasEditAccess = !!collab;
    }

    if (!hasEditAccess) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(403).json({ error: 'Not authorized to add attachments' });
    }

    if (!req.file) return res.status(400).json({ error: 'File is required' });

    const attachment = new FileAttachment({
      note_id: req.params.note_id,
      uploaded_by: req.user.user_id,
      file_name: req.file.originalname,
      file_url: getPublicFileUrl(req.file),
      file_size: req.file.size,
      file_type: req.file.filename.split('.').pop(),
      mime_type: req.file.mimetype,
      description: description || ''
    });

    await attachment.save();
    return res.status(201).json(attachment);
  } catch (error) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return next(error);
  }
});

router.get('/:note_id/attachments', verifyToken, async (req, res, next) => {
  try {
    const note = await StudyNote.findOne({ note_id: req.params.note_id }, { _id: 0, note_id: 1, user_id: 1, is_public: 1 });
    if (!note) return res.status(404).json({ error: 'Note not found' });

    // Previously unauthenticated-for-access: any logged-in user could list
    // (and therefore download) attachments of any private note by guessing
    // its note_id, since this route never checked the note's visibility.
    if (!(await canViewNote(note, req.user))) {
      return res.status(403).json({ error: 'Access denied' });
    }

    const attachments = await FileAttachment.find(
      { note_id: req.params.note_id },
      { _id: 0 }
    ).sort({ created_at: -1 });

    return res.status(200).json(attachments);
  } catch (error) {
    return next(error);
  }
});

router.delete('/:note_id/attachments/:attachment_id', verifyToken, async (req, res, next) => {
  try {
    // Previously fetched by attachment_id alone, so this endpoint would
    // happily delete an attachment even if it belonged to a *different*
    // note than the one in the URL - an authorization bypass since the
    // caller only needs to own/edit *some* note to pass the checks below.
    const attachment = await FileAttachment.findOne({
      attachment_id: req.params.attachment_id,
      note_id: req.params.note_id
    });
    if (!attachment) return res.status(404).json({ error: 'Attachment not found' });

    const note = await StudyNote.findOne({ note_id: req.params.note_id }, { _id: 0, note_id: 1, user_id: 1, is_public: 1 });
    if (!note) return res.status(404).json({ error: 'Note not found' });

    const isOwner = note.user_id === req.user.user_id;
    const isUploader = attachment.uploaded_by === req.user.user_id;
    const isAdmin = req.user.role === 'ADMIN';

    if (!isOwner && !isUploader && !isAdmin) {
      return res.status(403).json({ error: 'Not authorized' });
    }

    await FileAttachment.deleteOne({ attachment_id: req.params.attachment_id });

    if (attachment.file_url) {
      await unlinkUploadIfUnused(attachment.file_url);
    }

    return res.status(200).json({ message: 'Attachment deleted' });
  } catch (error) {
    return next(error);
  }
});

export default router;
