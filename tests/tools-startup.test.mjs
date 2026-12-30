// 使用者直接執行的入口：批次檔、預覽設定，以及沒有原始主資料時的開發工具。只在暫存副本執行。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
function temp(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ournotes startup-')); // 路徑含空白
  t.after(() => fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}

test('預覽設定使用有白名單的工作台伺服器，不直接公開整個專案', () => {
  const { configurations } = JSON.parse(fs.readFileSync(path.join(root, '.claude/launch.json'), 'utf8'));
  for (const { runtimeArgs } of configurations) {
    assert.ok(runtimeArgs.includes('tools/serve.py'));
    assert.ok(!runtimeArgs.includes('http.server'));
  }
});

test('沒有原始主資料時，轉檔與更新工具說明改用更新活動，不動現有資料', t => {
  const dir = temp(t);
  for (const name of ['tools', 'src']) fs.cpSync(path.join(root, name), path.join(dir, name), { recursive: true });
  // 有版本資料夾和 SOURCE.json，但主資料是空的：公開版與清理過的工作區都是這樣
  fs.mkdirSync(path.join(dir, 'data/raw/1.0.0.1/master'), { recursive: true });
  fs.writeFileSync(path.join(dir, 'data/raw/1.0.0.1/SOURCE.json'), '{}');
  const chart = path.join(dir, 'web/data/charts/1/easy.json');
  fs.mkdirSync(path.dirname(chart), { recursive: true });
  fs.writeFileSync(chart, '{}');
  for (const name of ['build-data', 'update-data']) {
    // 模擬網址表是空的，若沒有先擋下也不會連網
    const r = spawnSync(process.execPath, [`tools/${name}.mjs`], { cwd: dir, encoding: 'utf8', env: { ...process.env, UPDATE_DATA_MOCK: dir } });
    assert.equal(r.status, 1, name);
    assert.match(r.stderr, /沒有附原始主資料.*更新活動/, name);
    assert.doesNotMatch(r.stderr, /ENOENT|at file:/, name);
  }
  assert.ok(fs.existsSync(chart));
});

const windows = process.platform === 'win32';
const system = path.join(process.env.SystemRoot ?? '', 'System32');
const find = name => windows ? spawnSync('where', [name], { encoding: 'utf8' }).stdout?.split(/\r?\n/).filter(f => f && !f.includes('WindowsApps'))[0] : null;

test('批次檔：略過 Windows 商店的假 Python，缺少程式時用中文說明', { skip: windows ? false : '只在 Windows 執行' }, t => {
  const dir = temp(t), bin = path.join(dir, 'fake bin'), log = path.join(dir, 'ran.txt');
  fs.mkdirSync(path.join(dir, 'tools'));
  fs.mkdirSync(bin);
  for (const name of ['start.bat', 'import-otonote.bat', 'refresh.bat']) {
    const text = fs.readFileSync(path.join(root, name));
    assert.ok(!text.includes(Buffer.from([0xef, 0xbb, 0xbf])), name + ' 不能有 BOM');
    assert.ok(!/[^\r]\n/.test(text.toString('latin1')), name + ' 要用 CRLF，否則 cmd 可能找不到標籤');
    fs.writeFileSync(path.join(dir, name), text);
  }
  fs.writeFileSync(path.join(dir, 'tools/serve.py'), `import sys; open(r"${log}", "a").write(" ".join(sys.argv[1:]) + "\\n")`);
  fs.writeFileSync(path.join(dir, 'tools/refresh.mjs'), `import fs from 'node:fs'; fs.appendFileSync(${JSON.stringify(log)}, 'refresh ' + process.argv.slice(2).join(' ') + '\\n')`);
  // 商店的假 python.exe 存在但不能執行腳本。where.exe 收到這些參數也只會回報錯誤。
  fs.copyFileSync(path.join(system, 'where.exe'), path.join(bin, 'python.exe'));
  const run = (bat, args = [], ...dirs) => {
    fs.rmSync(log, { force: true });
    const env = Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^(path|py)$/i.test(k)));
    env.Path = [bin, ...dirs, system].join(';');
    const r = spawnSync('cmd.exe', ['/d', '/c', '.\\' + bat, ...args], { cwd: dir, encoding: 'utf8', env, stdio: ['ignore', 'pipe', 'pipe'] });
    return { ...r, ran: fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '' };
  };

  const node = path.dirname(process.execPath);
  let r = run('start.bat');
  assert.match(r.stdout, /需要 Python 3\.8 以上/);
  assert.equal(r.status, 1);
  for (const bat of ['import-otonote.bat', 'refresh.bat']) {
    r = run(bat);
    assert.match(r.stdout, /需要 Node\.js 20 以上/, bat);
    assert.equal(r.status, 1);
    assert.equal(r.ran, '');
  }
  r = run('import-otonote.bat', [], node);
  assert.match(r.stdout, /帳號與推薦隊已更新，但工作台需要 Python/);
  assert.equal(r.ran, 'refresh --skip-data\n');
  assert.match(run('import-otonote.bat', ['growth.txt'], node).stdout, /請雙擊更新/);
  assert.equal(run('refresh.bat', ['--no-tables'], node).ran, 'refresh --skip-data --no-tables\n');

  // pyenv-win 的 python 是批次檔，沒有用 call 呼叫的話，後面的步驟都不會執行。
  const shim = path.join(dir, 'shim'), python = find('python');
  if (python?.endsWith('.exe')) {
    fs.rmSync(path.join(bin, 'python.exe'));
    fs.mkdirSync(shim);
    fs.writeFileSync(path.join(shim, 'python.bat'), `@"${python}" %*\r\n`);
    r = run('start.bat', [], shim);
    assert.equal(r.ran.trim(), '--open-local --quiet', r.stdout + r.stderr);
    fs.copyFileSync(path.join(system, 'where.exe'), path.join(bin, 'python.exe'));
  }

  const py = find('py');
  if (!py) return t.diagnostic('沒有 py 啟動器，略過能正常開啟的情況');
  r = run('start.bat', ['--port', '8010'], path.dirname(py));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.ran.trim(), '--open-local --quiet --port 8010');
  r = run('import-otonote.bat', ['my growth.json'], node, path.dirname(py));
  assert.equal(r.status, 0, r.stdout + r.stderr);
  assert.equal(r.ran.replace(/\r/g, ''), `refresh --skip-data --account ${path.join(dir, 'my growth.json')}\n--open-account\n`);
});
