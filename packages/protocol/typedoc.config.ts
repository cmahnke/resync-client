export default {
  entryPoints: ["./src/index.ts"],
  tsconfig: "./tsconfig.build.json",
  out: "../../docs/api",
  plugin: ["typedoc-plugin-markdown"],
  theme: "markdown",
  readme: "none",
  hidePageTitle: true
};
