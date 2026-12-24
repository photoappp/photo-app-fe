const fs = require("node:fs");
const path = require("node:path");
const { createHash } = require("node:crypto");

function digest(value) {
  return createHash("sha256").update(value).digest("hex");
}

function tree(root, excluded = new Set()) {
  const files = [];
  function visit(file) {
    if (excluded.has(file)) return;
    const stat = fs.lstatSync(file);
    if (stat.isSymbolicLink()) throw new Error("Unexpected link in " + file);
    if (stat.isDirectory()) {
      for (const item of fs.readdirSync(file).sort()) visit(file + "/" + item);
    } else files.push([file, digest(fs.readFileSync(file))]);
  }
  if (fs.existsSync(root)) visit(root);
  return files;
}

function outputHash() {
  return digest(
    JSON.stringify(
      tree(
        "android",
        new Set([
          "android/.gradle",
          "android/.kotlin",
          "android/.cxx",
          "android/build",
          "android/app/.cxx",
          "android/app/build",
        ]),
      ),
    ),
  );
}

function inputHash() {
  const { exp } = require("@expo/config").getConfig(process.cwd());
  const files = new Set([
    __filename,
    "app.config.js",
    "app.json",
    "package.json",
    "package-lock.json",
    "node_modules/.bin/expo.cmd",
    "node_modules/expo/package.json",
    "node_modules/react-native/package.json",
    ...require("../plugins/androidGradleCompat.cjs").targets,
    ...Object.keys(require.cache),
  ]);
  for (const name of Object.keys(require("../package.json").dependencies)) {
    files.add(path.join("node_modules", name, "package.json"));
  }
  for (const name of [
    "@expo/cli",
    "@expo/prebuild-config",
    "@expo/config-plugins",
  ]) {
    files.add(
      require.resolve(name + "/package.json", {
        paths: [path.dirname(require.resolve("expo/package.json"))],
      }),
    );
  }
  if (fs.existsSync("node_modules/.package-lock.json"))
    files.add("node_modules/.package-lock.json");
  for (const name of fs.readdirSync("modules")) {
    for (const file of ["expo-module.config.json", "package.json"])
      files.add(path.join("modules", name, file));
  }
  for (const file of fs.readdirSync(".")) {
    if (/^\.env($|\.)|^react-native\.config\.|^app\.config\./.test(file))
      files.add(file);
  }
  for (const [file] of tree("patches")) {
    for (const [, target] of fs
      .readFileSync(file, "utf8")
      .matchAll(/^\+\+\+ b\/(node_modules\/[^\r\n\t]+)/gm))
      files.add(target);
  }
  const environment = Object.keys(process.env)
    .filter(
      (key) =>
        /^(EXPO_|EAS_|PICQLY_|NODE_|JAVA_HOME$|ANDROID_HOME$|ANDROID_SDK_ROOT$)/.test(
          key,
        ) && key !== "PICQLY_BUILD_REPORT_DIR",
    )
    .sort()
    .map((key) => [key, process.env[key]]);
  return digest(
    JSON.stringify({
      schema: 1,
      root: fs.realpathSync("."),
      node: process.version,
      exec: process.execPath,
      exp,
      environment,
      files: [...files]
        .sort()
        .map((file) => [file, digest(fs.readFileSync(file))]),
      trees: ["patches", "plugins", "assets/images", "firebase"].map((dir) =>
        tree(dir),
      ),
    }),
  );
}

if (require.main === module) {
  const inputs = inputHash();
  const outputs = outputHash();
  process.stdout.write(
    JSON.stringify({
      inputs,
      outputs,
      installedLock: fs.existsSync("node_modules/.package-lock.json"),
    }),
  );
}
