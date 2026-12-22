import { parentPort, workerData } from 'worker_threads';
import { extractText, getDocumentProxy } from 'unpdf';

// Runs in its own thread: parsing is pure CPU work and would otherwise freeze
// every request and socket on this instance while it runs.
try {
  const pdf = await getDocumentProxy(new Uint8Array(workerData));
  const { totalPages, text } = await extractText(pdf, { mergePages: false });
  parentPort.postMessage({ ok: true, text: text.join('\n\n'), pages: totalPages });
} catch (err) {
  parentPort.postMessage({ ok: false, encrypted: err?.name === 'PasswordException' });
}
