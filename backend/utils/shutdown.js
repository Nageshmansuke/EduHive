import { flushAllWhiteboards } from '../services/whiteboardState.js';

export const createGracefulShutdown = ({
  httpServer,
  io,
  mongoose,
  flushWhiteboards = flushAllWhiteboards,
  onStart = () => {},
  onEnd = async () => {},
  timeoutMs = 10000,
  exit = (code) => process.exit(code)
}) => {
  let shutdownPromise = null;

  return (signal) => {
    if (shutdownPromise) {
      return shutdownPromise;
    }

    shutdownPromise = (async () => {
      console.log(`\n${signal} received. Starting graceful shutdown...`);

      const forceExitTimer = setTimeout(() => {
        console.error('Graceful shutdown timed out; forcing exit.');
        exit(1);
      }, timeoutMs);
      forceExitTimer.unref();

      try {
        onStart();
        if (io) {
          await new Promise((resolve) => {
            io.close(() => resolve());
            httpServer?.closeIdleConnections?.();
          });
        }

        if (httpServer?.listening) {
          await new Promise((resolve) => {
            httpServer.close(() => resolve());
            httpServer.closeIdleConnections?.();
          });
        }
        console.log('✓ HTTP server and Socket.IO closed');

        if (flushWhiteboards) {
          try {
            const summary = await flushWhiteboards();
            if (summary?.total > 0) {
              console.log(
                `✓ Whiteboard flush complete (flushed: ${summary.flushed}, failed: ${summary.failed})`
              );
            }
          } catch (flushErr) {
            console.error('Error flushing whiteboard states during shutdown:', flushErr.message);
          }
        }

        if (mongoose?.connection && mongoose.connection.readyState !== 0) {
          await mongoose.connection.close();
          console.log('✓ MongoDB connection closed');
        }

        await onEnd();
        clearTimeout(forceExitTimer);
        console.log('✓ Graceful shutdown complete');
        exit(0);
      } catch (err) {
        clearTimeout(forceExitTimer);
        console.error('Error during graceful shutdown:', err);
        exit(1);
      }
    })();

    return shutdownPromise;
  };
};
