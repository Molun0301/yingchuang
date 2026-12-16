const fs = require('node:fs/promises');
const path = require('node:path');
const { readJson } = require('./discovery.cjs');

// 场景包和工程描述共同决定识别结果。散装工程还引用独立材质和着色器，每次都重新检查。
function cacheKey(theme) {
  return JSON.stringify([theme.source, theme.sourceStamp, theme.projectStamp, theme.engineRoots]);
}

function createFeatureIndex({ directory, runWorker, onFeatures }) {
  const file = path.join(directory, 'cache', 'scene-features-v2.json');
  let cache = new Map(), controller, saving = Promise.resolve();
  const ready = readJson(file).then(data => {
    for (const [key, value] of Object.entries(data || {})) {
      if (Array.isArray(value?.time) && Array.isArray(value?.xray)) cache.set(key, value);
    }
  });

  function save() {
    saving = saving.then(async () => {
      await fs.mkdir(path.dirname(file), { recursive: true });
      await fs.writeFile(file + '.writing', JSON.stringify(Object.fromEntries(cache)));
      await fs.rename(file + '.writing', file);
    }).catch(error => console.warn('写入特效索引失败', error.message));
  }

  function start(library, force) {
    controller?.abort();
    const { signal } = controller = new AbortController();
    const groups = new Map(), retained = new Map();
    for (const theme of library.themes) {
      if (!theme.available || theme.type !== 'scene') continue;
      const key = cacheKey(theme);
      const cached = cache.get(key);
      if (cached && !force) {
        theme.features = cached;
        retained.set(key, cached);
      } else {
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key).push(theme);
      }
    }
    const dirty = cache.size !== retained.size;
    cache = retained;
    library.analyzing = groups.size > 0;
    if (!library.analyzing) {
      if (dirty) save();
      return;
    }
    const byId = new Map(), themes = [];
    for (const [key, group] of groups) {
      const { id, source, engineRoots } = group[0];
      byId.set(id, { key, group });
      themes.push({ id, source, engineRoots });
    }
    function publish(results, done) {
      if (signal.aborted) return;
      const changes = {};
      for (const [id, features] of Object.entries(results)) {
        const { key, group } = byId.get(id);
        for (const theme of group) {
          theme.features = features;
          changes[theme.id] = features;
        }
        if (!features.unknown && path.extname(group[0].source).toLowerCase() === '.pkg') cache.set(key, features);
      }
      library.analyzing = !done;
      onFeatures({ revision: library.revision, changes, done });
      if (done && (dirty || cache.size)) save();
    }
    // 先交付目录。整批共用一个进程，按时间分段推送，避免每张场景都启动解释器。
    setImmediate(async () => {
      if (signal.aborted) return;
      try {
        const last = await runWorker({ operation: 'features', themes, stream: true }, signal,
          event => publish(event.features, false));
        publish(last, true);
      } catch (error) {
        if (!signal.aborted) {
          console.warn('读取壁纸特效失败', error.message);
          publish({}, true);
        }
      }
    });
  }
  return { ready, start, close() { controller?.abort(); return saving; } };
}

module.exports = { createFeatureIndex };
