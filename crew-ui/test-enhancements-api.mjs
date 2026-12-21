// The same fixture drives browser QA and this bounded integration check.
process.argv.push('--check');
await import('./test-enhancements-browser.mjs');
