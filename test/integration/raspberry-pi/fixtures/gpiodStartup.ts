import readline from "node:readline";

const mode = process.argv[process.argv.indexOf("--chip") + 1];

if (mode === "exit") process.exit(2);

const reader = readline.createInterface({ input: process.stdin });

if (mode !== "silent") {
  setTimeout(() => {
    process.stdout.write('null\n{"type":"ready"}\n');
  }, 75);
}

reader.on("line", line => {
  const request = JSON.parse(line) as { id: string; command: string };

  process.stdout.write(JSON.stringify({ id: request.id, ok: true, value: false }) + "\n");

  if (request.command === "close") reader.close();
});
