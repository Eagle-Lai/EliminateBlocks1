const fs = require('node:fs');
const path = require('node:path');
const { manifestName, sourceSnapshot, readRuntime, assertSameSource } = require('./provenance');

const started = new Map();
exports.throwError = true;

exports.onBeforeBuild = function (options, result) {
    const key = path.resolve(result.dest);
    started.delete(key);
    fs.rmSync(path.join(key, manifestName), { force: true });
    started.set(key, sourceSnapshot(Editor.Project.path));
};

exports.onAfterBuild = function (options, result) {
    const key = path.resolve(result.dest);
    const before = started.get(key);
    started.delete(key);
    if (!before) throw Error('未捕获构建开始时的源码状态');
    const source = sourceSnapshot(Editor.Project.path);
    assertSameSource(before, source);
    const { runtimeHash } = readRuntime(key, options.platform);
    const data = { schema: 1, platform: options.platform, builtAt: new Date().toISOString(), ...source, runtimeHash };
    fs.writeFileSync(path.join(key, manifestName), JSON.stringify(data, null, 2) + '\n');
};
