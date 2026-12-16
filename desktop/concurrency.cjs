// 限制同时打开的文件数，保留输入顺序，避免同名工程的优先级受磁盘速度影响。
async function mapLimit(items, limit, visit) {
  const results = new Array(items.length);
  let next = 0;
  async function work() {
    while (next < items.length) {
      const i = next++;
      results[i] = await visit(items[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(items.length, limit) }, work));
  return results;
}

module.exports = { mapLimit };
