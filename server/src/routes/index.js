const express = require('express');
const eventRoutes = require('./eventRoutes');
const tableRoutes = require('./tableRoutes');
const guestRoutes = require('./guestRoutes');
const ruleRoutes = require('./ruleRoutes');
const planRoutes = require('./planRoutes');

const router = express.Router();

router.use(eventRoutes);
router.use(tableRoutes);
router.use(guestRoutes);
router.use(ruleRoutes);
router.use(planRoutes);

module.exports = router;
