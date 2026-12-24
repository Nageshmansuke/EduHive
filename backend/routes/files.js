import express from 'express';
import { verifyToken } from '../middleware/auth.js';
import { checkUploadAccess } from '../middleware/upload.js';
import { validate } from '../middleware/validate.js';
import { signFileToken } from '../config/jwt.js';
import { fileLinkBodySchema } from '../schemas/validation.js';
import { asyncHandler } from '../utils/errors.js';

const router = express.Router();

/**
 * A link that opens one file in a new tab without the login cookie. Safari and
 * private windows block that cookie because the site and the API have different
 * domains. The link names one file and one user, and access is checked again when
 * it is used, so it stops working if the user loses access.
 */
router.post('/link', verifyToken, validate({ body: fileLinkBodySchema }), asyncHandler(async (req, res) => {
  const { path } = req.body;
  await checkUploadAccess(path, req.user);
  res.status(200).json({ url: `${path}?access=${signFileToken({ user_id: req.user.user_id, path })}` });
}));

export default router;
