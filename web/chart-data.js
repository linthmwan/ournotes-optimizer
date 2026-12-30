// Pages 更新取得的譜面和遊戲資料一起保存、傳入 Worker。內附和本機譜面沿用檔案。
export async function chartData(chart) {
  if (chart.inline) return chart.inline;
  const res = await fetch('data/' + chart.file).catch(() => null);
  if (!res?.ok) throw Error('無法讀取譜面，請檢查連線後再試。');
  return res.json();
}
