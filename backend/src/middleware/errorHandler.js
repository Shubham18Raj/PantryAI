const mongoose = require("mongoose");
const { ZodError } = require("zod");
const config = require("../config/env");

function isValidHttpErrorStatus(statusCode) {
  return (
    Number.isInteger(statusCode) && statusCode >= 400 && statusCode <= 599
  );
}

function errorHandler(err, req, res, next) {
  if (res.headersSent) {
    return next(err);
  }

  let statusCode = 500;
  let code = "INTERNAL_SERVER_ERROR";
  let message = "An unexpected server error occurred.";
  let errors;

  if (err instanceof ZodError) {
    statusCode = 400;
    code = "VALIDATION_ERROR";
    message = "Validation failed.";
    errors = err.issues.map((issue) => ({
      field: issue.path.join("."),
      message: issue.message,
    }));
  } else if (err instanceof mongoose.Error.CastError) {
    statusCode = 400;
    code = "INVALID_RESOURCE_ID";
    message = "Invalid resource identifier.";
  } else if (err instanceof mongoose.Error.ValidationError) {
    statusCode = 400;
    code = "VALIDATION_ERROR";
    message = "Validation failed.";
    errors = Object.values(err.errors).map((fieldError) => ({
      field: fieldError.path,
      message: fieldError.message,
    }));
  } else if (err && err.code === 11000) {
    statusCode = 409;
    code = "DUPLICATE_RESOURCE";
    message = "A resource with the same unique value already exists.";
  } else if (
    err instanceof SyntaxError &&
    err.type === "entity.parse.failed" &&
    (err.status === 400 || err.statusCode === 400)
  ) {
    statusCode = 400;
    code = "INVALID_JSON";
    message = "Malformed JSON request body.";
  } else if (
    err &&
    err.type === "entity.too.large" &&
    (err.status === 413 || err.statusCode === 413)
  ) {
    statusCode = 413;
    code = "PAYLOAD_TOO_LARGE";
    message = "Request payload exceeds the maximum allowed size.";
  } else if (
    err &&
    isValidHttpErrorStatus(err.statusCode) &&
    typeof err.code === "string" &&
    err.code.trim().length > 0
  ) {
    statusCode = err.statusCode;
    code = err.code.trim();
    if (statusCode < 500 || config.isDevelopment) {
      message = err.message || message;
    }
  }

  if (statusCode >= 500) {
    console.error(
      `[Error] ${req.method} ${req.originalUrl} (${code}):`,
      err && err.stack ? err.stack : err
    );
  }

  const response = {
    success: false,
    message,
    code,
  };

  if (errors && errors.length > 0) {
    response.errors = errors;
  }

  if (config.isDevelopment && err && err.stack) {
    response.stack = err.stack;
  }

  res.status(statusCode).json(response);
}

module.exports = errorHandler;
