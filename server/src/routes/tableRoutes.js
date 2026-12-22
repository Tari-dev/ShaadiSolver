const express = require('express');
const validate = require('../middleware/validate');
const { idParams, updateTableSchema } = require('../validation/schemas');
const tableController = require('../controllers/tableController');

const router = express.Router();

router.patch(
  '/tables/:id',
  validate({ params: idParams, body: updateTableSchema }),
  tableController.updateTable,
);
router.delete('/tables/:id', validate({ params: idParams }), tableController.deleteTable);

module.exports = router;
