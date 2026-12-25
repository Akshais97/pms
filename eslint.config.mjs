import next from "eslint-config-next/core-web-vitals";
import ts from "eslint-config-next/typescript";
const config = [
  ...next,
  ...ts,
  { ignores: [".next/**", ".data/**", "demo_backup/**", ".agents/**", ".taste-skill/**", "node_modules/**", "playwright-report/**", "test-results/**", "next-env.d.ts", "public/**"] },
];
export default config;
