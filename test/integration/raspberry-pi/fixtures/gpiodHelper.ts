import fs from "node:fs";
import path from "node:path";
import readline from "node:readline";
import { fileURLToPath } from "node:url";

interface Command {
  id: string;
  command: string;
  line?: number;
  value?: boolean;
}

const logPath = path.join(path.dirname(fileURLToPath(import.meta.url)), "commands.jsonl");
const reader = readline.createInterface({ input: process.stdin });

process.stdout.write(`${JSON.stringify({ type: "ready", chip: "gpiochip-smoke", outputLines: [17], inputLines: [18] })}\n`);

reader.on("line", line => {
  const message = JSON.parse(line) as Command;
  fs.appendFileSync(logPath, `${JSON.stringify(message)}\n`);

  const value = message.command === "read" ? true : undefined;
  process.stdout.write(`${JSON.stringify({ id: message.id, ok: true, value })}\n`);

  if (message.command === "close") reader.close();
});
