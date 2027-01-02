import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: [
      "src/app/weight/**",
      "src/app/running/**",
      "src/app/running-settings/**",
      "src/app/diet/**",
      "src/app/food-settings/**",
      "src/components/care/**",
      "src/lib/care/**",
    ],
    rules: {
      "react-hooks/set-state-in-effect": "off",
    },
  },
  globalIgnores([
    ".next/**",
    "out/**",
    "build/**",
    "logs/**",
    "data/**",
    "next-env.d.ts",
    "node_modules/**",
    "src/generated/prisma/**",
  ]),
]);

export default eslintConfig;
