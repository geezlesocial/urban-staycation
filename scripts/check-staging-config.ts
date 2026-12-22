import { stagingConfigurationErrors } from "../src/lib/staging-config";

const errors = stagingConfigurationErrors(process.env);
if (errors.length) {
  console.error(`Invalid staging configuration (variable names only): ${errors.join(", ")}`);
  process.exitCode = 1;
} else {
  console.log("Staging configuration is structurally valid; values redacted.");
}
