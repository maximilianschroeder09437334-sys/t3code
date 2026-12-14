// Stand-in for the local model launcher setting: `<exit code> <stdout> acquire|release ...`.
const [mode, output] = process.argv.slice(2);
if (output) console.log(output);
process.exitCode = Number(mode);
