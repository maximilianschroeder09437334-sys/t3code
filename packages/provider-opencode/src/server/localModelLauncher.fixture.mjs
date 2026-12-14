// Stand-in for the local model launcher setting: `<exit code | "hang"> <stdout> acquire|release ...`.
const [mode, output] = process.argv.slice(2);
if (output) console.log(output);
// Ends on its own so a missed kill leaves no orphan behind.
if (mode === "hang") setTimeout(() => {}, 20_000);
else process.exitCode = Number(mode);
