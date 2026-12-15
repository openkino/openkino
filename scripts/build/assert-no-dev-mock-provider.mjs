import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const forbidden =
  /Mock[ ·，]+(?:本地模拟|返回固定示例文本|固定测试素材|文本测试结果|使用固定测试素材|输出为固定测试素材|为固定测试素材|不消耗积分|不收费|不调用付费模型|编辑流程|能力说明|0)|手动 Mock Text|使用本地模拟|创建并运行 Mock 编辑任务|固定九分镜样本|mock-inpaint-|__openkinoDevServer|paper-boat\.(?:png|mp4|mp3)/i;

export async function assertNoDevMockProvider() {
  for (const directory of ["dist", "dist-electron"]) {
    const root = new URL(`../../${directory}/`, import.meta.url);
    const files = await readdir(root, { recursive: true });
    assert(
      files.some(file => /\.[cm]?js$/.test(file)),
      `${directory} has no built JavaScript`,
    );
    for (const file of files) {
      assert.doesNotMatch(file, forbidden, `Development Mock fixture shipped: ${directory}/${file}`);
      if (!/\.[cm]?js(?:\.map)?$/.test(file)) continue;
      const built = (await readFile(new URL(file, root), "utf8")).replace(/\\u([a-f\d]{4})/gi, (_, hex) =>
        String.fromCharCode(parseInt(hex, 16)),
      );
      const match = built.match(forbidden);
      assert(!match, `Development Mock marker "${match?.[0]}" in ${directory}/${file}`);
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await assertNoDevMockProvider();
  console.log("Production renderer and Electron bundles contain no development Mock markers or fixtures.");
}
