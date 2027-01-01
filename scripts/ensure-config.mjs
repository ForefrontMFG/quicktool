// Runs after `npm install`: your own settings file, made from the example the first time.
import { copyFileSync, existsSync } from "node:fs";

if (!existsSync("quicktool.config.json")) {
  copyFileSync("quicktool.config.example.json", "quicktool.config.json");
  console.log("Made quicktool.config.json. Put your machine in it (docs/configuration.md).");
}
