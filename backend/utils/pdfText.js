import { Worker } from 'worker_threads';
import { AppError } from './errors.js';

const TIMEOUT_MS = 20_000;

/** Extract text off the main thread, with a time and memory ceiling for hostile files. */
export const extractPdfText = (buffer) => new Promise((resolve, reject) => {
  if (buffer.subarray(0, 1024).indexOf('%PDF-') === -1) {
    reject(new AppError('This file is not a PDF.', 400));
    return;
  }
  const worker = new Worker(new URL('./pdfWorker.js', import.meta.url), {
    workerData: new Uint8Array(buffer),
    resourceLimits: { maxOldGenerationSizeMb: 256 }
  });
  const done = (fn, value) => {
    clearTimeout(timer);
    worker.removeAllListeners();
    worker.on('error', () => {});
    worker.terminate();
    fn(value);
  };
  const timer = setTimeout(() => done(reject, new AppError('This PDF took too long to read. Try a smaller file.', 422)), TIMEOUT_MS);
  worker.once('message', (m) => {
    if (m.ok) return done(resolve, { text: m.text, pages: m.pages });
    if (m.encrypted) return done(reject, new AppError('Password-protected PDFs are not supported.', 400));
    return done(reject, new AppError('Invalid or corrupted PDF file.', 400));
  });
  worker.once('error', () => done(reject, new AppError('This PDF could not be processed.', 422)));
});
