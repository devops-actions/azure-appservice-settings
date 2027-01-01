// The newer @actions packages only ship as ES modules, with just an "import" entry.
// Jest looks for a "require" entry, so allow "import" for these packages only.
module.exports = (request, options) =>
  options.defaultResolver(
    request,
    request.startsWith('@actions/')
      ? { ...options, conditions: [...(options.conditions || []), 'import'] }
      : options
  );
