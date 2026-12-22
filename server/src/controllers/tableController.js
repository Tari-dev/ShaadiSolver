const asyncHandler = require('../utils/asyncHandler');
const tableService = require('../services/tableService');

const listTables = asyncHandler(async (req, res) => {
  res.json({ tables: await tableService.listTables(req.validated.params.id) });
});

const createTable = asyncHandler(async (req, res) => {
  const table = await tableService.createTable(req.validated.params.id, req.validated.body);
  res.status(201).json(table);
});

const updateTable = asyncHandler(async (req, res) => {
  res.json(await tableService.updateTable(req.validated.params.id, req.validated.body));
});

const deleteTable = asyncHandler(async (req, res) => {
  res.json(await tableService.deleteTable(req.validated.params.id));
});

module.exports = { listTables, createTable, updateTable, deleteTable };
