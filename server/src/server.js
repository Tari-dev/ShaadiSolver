const env = require('./config/env');
const { connectDb, disconnectDb } = require('./config/db');
const app = require('./app');

async function start() {
  try {
    await connectDb();
    const server = app.listen(env.port, () => {
      console.log(`Shaadi Seating Solver API listening on http://localhost:${env.port}`);
    });

    const shutdown = async (signal) => {
      console.log(`\n${signal} received, shutting down.`);
      server.close(async () => {
        await disconnectDb();
        process.exit(0);
      });
    };
    process.on('SIGINT', () => shutdown('SIGINT'));
    process.on('SIGTERM', () => shutdown('SIGTERM'));
  } catch (error) {
    console.error('Failed to start server:', error.message);
    process.exit(1);
  }
}

start();
