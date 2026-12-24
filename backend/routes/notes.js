import express from 'express';
import fs from 'fs';
import StudyNote from '../models/StudyNote.js';
import NoteCollaboration from '../models/NoteCollaboration.js';
import FileAttachment from '../models/FileAttachment.js';
import User from '../models/User.js';
import { verifyToken } from '../middleware/auth.js';
import { uploadLimiter, shareLimiter } from '../middleware/rateLimiters.js';
import { validate } from '../middleware/validate.js';
import { noteListQuerySchema, createNoteBodySchema, updateNoteBodySchema, shareNoteBodySchema } from '../schemas/validation.js';
import { upload, getPublicFileUrl, unlinkUploadIfUnused, assertFileContent, DOCUMENT_KINDS, MATERIAL_KINDS } from '../middleware/upload.js';
import { trackNoteCreated } from '../utils/gamification.js';
import { deleteNoteCascade } from '../utils/cascadeDelete.js';
import { AppError } from '../utils/errors.js';
import { parsePagination, applyPaginationHeaders, slicePaginatedDocs } from '../utils/pagination.js';
import { assertCanCreateIn, canViewNote, canEditNote, getMyGroupIds } from '../services/accessService.js';

const router = express.Router();

router.get('/', verifyToken, validate({ query: noteListQuerySchema }), async (req, res, next) => {
  try {
    const { course_id, group_id, user_id, public_only } = req.query;
    const query = {};
    const myGroups = await getMyGroupIds(req.user.user_id);

    if (course_id) query.course_id = course_id;

    if (group_id) {
      if (!myGroups.has(group_id) && req.user.role !== 'ADMIN') return res.status(403).json({ error: 'You are not a member of this study group' });
      query.group_id = group_id;
    } else if (public_only === 'true') {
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
        { is_public: true },
        { group_id: { $in: [...myGroups] } }
      ];
    }

    const { page, limit, skip } = parsePagination(req.query);
    const docs = await StudyNote.find(query, { _id: 0, __v: 0, file_path: 0 })
      .sort({ updated_at: -1 })
      .skip(skip)
      .limit(limit + 1)
      .lean();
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
      { _id: 0, __v: 0 }
    ).sort({ created_at: -1 }).limit(100).lean();

    const noteIds = collaborations.map(c => c.note_id);
    const notes = await StudyNote.find({ note_id: { $in: noteIds } }, { _id: 0, __v: 0, file_path: 0 }).lean();
    const byId = new Map(notes.map((n) => [n.note_id, n]));

    const result = collaborations
      .map((collab) => ({ ...collab, note: byId.get(collab.note_id) }))
      .filter((item) => item.note);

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
    const { title, content, course_id, group_id, tags, is_public } = req.body;
    await assertCanCreateIn({ course_id, group_id }, req.user, { courseRequired: false });

    const note = new StudyNote({
      user_id: req.user.user_id,
      user_name: req.user.name,
      title,
      content: content || '',
      course_id: course_id || null,
      group_id: group_id || null,
      tags: tags || [],
      is_public: is_public || false,
      file_type: 'TEXT'
    });
    await note.save();
    await trackNoteCreated(req.user);

    const { _id, file_path, ...saved } = note.toObject();
    return res.status(201).json(saved);
  } catch (error) {
    return next(error);
  }
});

router.post('/upload', verifyToken, uploadLimiter, upload.single('file'), async (req, res, next) => {
  try {
    const { title, course_id, group_id, is_public } = req.body;
    if (!title || !req.file) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(400).json({ error: 'Title and file are required' });
    }
    if ([title, course_id, group_id].some((v) => v !== undefined && typeof v !== 'string')) throw new AppError('Invalid fields', 400);
    await assertCanCreateIn({ course_id, group_id }, req.user, { courseRequired: false });
    await assertFileContent(req.file, DOCUMENT_KINDS);

    let fileType = 'TEXT';
    if (req.file.kind === 'pdf') fileType = 'PDF';
    else if (req.file.kind === 'md') fileType = 'MARKDOWN';

    const note = new StudyNote({
      user_id: req.user.user_id,
      user_name: req.user.name,
      title,
      course_id: course_id || null,
      group_id: group_id || null,
      is_public: is_public === 'true',
      file_path: req.file.path,
      file_url: getPublicFileUrl(req.file),
      file_type: fileType
    });
    await note.save();
    await trackNoteCreated(req.user);

    const { _id, file_path, ...saved } = note.toObject();
    return res.status(201).json(saved);
  } catch (error) {
    if (req.file) fs.unlink(req.file.path, () => {});
    return next(error);
  }
});

router.patch('/:note_id', verifyToken, validate({ body: updateNoteBodySchema }), async (req, res, next) => {
  try {
    const { note_id } = req.params;
    const note = await StudyNote.findOne({ note_id }, { _id: 0, note_id: 1, user_id: 1, is_public: 1, group_id: 1 }).lean();
    if (!note) return res.status(404).json({ error: 'Note not found' });
    if (!(await canEditNote(note, req.user))) return res.status(403).json({ error: 'Not authorized' });

    const { title, content, tags, is_public, expected_version } = req.body;
    const changes = { updated_at: new Date() };
    if (title !== undefined) changes.title = title;
    if (content !== undefined) changes.content = content;
    if (tags !== undefined) changes.tags = tags;
    if (is_public !== undefined) {
      // A collaborator may edit the text, but only the owner decides who sees it.
      if (is_public !== note.is_public && note.user_id !== req.user.user_id && req.user.role !== 'ADMIN') {
        return res.status(403).json({ error: 'Only the owner can change who can see this note' });
      }
      changes.is_public = is_public;
    }

    // Optimistic concurrency: the version check is part of the atomic update, so
    // of two people saving over the same copy, the second is told, not overwritten.
    const filter = { note_id };
    if (expected_version !== undefined) filter.version = expected_version;
    const updated = await StudyNote.findOneAndUpdate(filter, { $set: changes, $inc: { version: 1 } }, {
      returnDocument: 'after', projection: { _id: 0, __v: 0, file_path: 0 }
    }).lean();
    if (!updated) {
      const current = await StudyNote.findOne({ note_id }, { _id: 0, __v: 0, file_path: 0 }).lean();
      if (!current) return res.status(404).json({ error: 'Note not found' });
      return res.status(409).json({ error: 'This note was changed by someone else since you opened it.', current });
    }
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

router.post('/:note_id/share', verifyToken, shareLimiter, validate({ body: shareNoteBodySchema }), async (req, res, next) => {
  try {
    const { email, shared_with, permission_level } = req.body;
    const { note_id } = req.params;
    const note = await StudyNote.findOne({ note_id }, { _id: 0, user_id: 1 }).lean();
    if (!note) return res.status(404).json({ error: 'Note not found' });
    if (note.user_id !== req.user.user_id && req.user.role !== 'ADMIN') return res.status(403).json({ error: 'Not authorized' });

    const target = await User.findOne(email ? { email } : { user_id: shared_with }, { _id: 0, user_id: 1, name: 1 }).lean();
    if (!target) return res.status(404).json({ error: 'No EduHive account found for that person' });
    if (target.user_id === note.user_id) return res.status(400).json({ error: 'Cannot share a note with its owner' });

    const collab = await NoteCollaboration.findOneAndUpdate(
      { note_id, shared_with: target.user_id },
      { $set: { permission_level, shared_with_name: target.name, updated_at: new Date() }, $setOnInsert: { owner_id: note.user_id } },
      { upsert: true, returnDocument: 'after', setDefaultsOnInsert: true, projection: { _id: 0, __v: 0 } }
    ).lean();
    return res.status(200).json(collab);
  } catch (error) {
    return next(error);
  }
});

router.get('/:note_id/collaborators', verifyToken, async (req, res, next) => {
  try {
    const note = await StudyNote.findOne({ note_id: req.params.note_id }, { _id: 0, note_id: 1, user_id: 1, is_public: 1, group_id: 1 });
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
    const note = await StudyNote.findOne({ note_id: req.params.note_id }, { _id: 0, note_id: 1, user_id: 1, is_public: 1, group_id: 1 });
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
    const note = await StudyNote.findOne({ note_id: req.params.note_id }, { _id: 0, note_id: 1, user_id: 1, is_public: 1, group_id: 1 });

    if (!note) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(404).json({ error: 'Note not found' });
    }

    if (!(await canEditNote(note, req.user))) {
      if (req.file) fs.unlink(req.file.path, () => {});
      return res.status(403).json({ error: 'Not authorized to add attachments' });
    }

    if (!req.file) return res.status(400).json({ error: 'File is required' });
    await assertFileContent(req.file, MATERIAL_KINDS);

    const attachment = new FileAttachment({
      note_id: req.params.note_id,
      uploaded_by: req.user.user_id,
      file_name: req.file.originalname,
      file_url: getPublicFileUrl(req.file),
      file_size: req.file.size,
      file_type: req.file.kind,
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
    const note = await StudyNote.findOne({ note_id: req.params.note_id }, { _id: 0, note_id: 1, user_id: 1, is_public: 1, group_id: 1 });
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

    const note = await StudyNote.findOne({ note_id: req.params.note_id }, { _id: 0, note_id: 1, user_id: 1, is_public: 1, group_id: 1 });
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
