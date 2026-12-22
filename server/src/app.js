const express = require('express');
const cors = require('cors');
const env = require('./config/env');
const apiRoutes = require('./routes');
const notFound = require('./middleware/notFound');
const errorHandler = require('./middleware/errorHandler');

const app = express();

app.disable('x-powered-by');

app.use(
  cors({
    origin(origin, callback) {
      if (!origin || env.nodeEnv !== 'production' || env.clientOrigins.includes(origin)) {
        callback(null, true);
        return;
      }
      const error = new Error('Origin not allowed by CORS.');
      error.status = 403;
      callback(error);
    },
  }),
);

app.use(express.json({ limit: '2mb' }));

app.get('/api/health', (req, res) => {
  res.json({ status: 'ok', service: 'shaadi-seating-solver' });
});

app.use('/api', apiRoutes);

app.use(notFound);
app.use(errorHandler);

module.exports = app;
