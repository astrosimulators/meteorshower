// SPDX-License-Identifier: AGPL-3.0-only

// One catalog for presets, peak planning, search and translated labels.
// Coordinates are degrees north/east and elevations are metres above sea level.
// Sources and scope for the candidate sites are in docs/decisions.md.
function site(name, chineseName, latitude, longitude, elevation) {
  return { name, chineseName, latitude, longitude, elevation };
}

export const sites = {
  guereins: site('Guéreins', '盖兰', 46.11, 4.78, 190),
  cumana: site('Cumaná', '库马纳', 10.47, -64.18, 10),
  geneva: site('Geneva', '日内瓦', 46.2, 6.15, 375),
  princeton: site('Princeton', '普林斯顿', 40.35, -74.65, 60),
  london: site('London', '伦敦', 51.51, -0.13, 25),
  chicago: site('Chicago', '芝加哥', 41.88, -87.63, 180),
  moncalieri: site('Moncalieri', '蒙卡列里', 45, 7.69, 220),
  bristol: site('Bristol', '布里斯托尔', 51.45, -2.59, 50),
  armagh: site('Armagh', '阿马', 54.35, -6.65, 60),
  flagstaff: site('Flagstaff', '弗拉格斯塔夫', 35.2, -111.66, 2100),
  kittPeak: site('Kitt Peak', '基特峰', 31.96, -111.6, 2096),
  negev: site('Negev', '内盖夫', 30.61, 34.76, 850),
  okinawa: site('Okinawa', '冲绳', 26.5, 128, 0),
  laPalma: site('La Palma', '拉帕尔马岛', 28.76, -17.89, 2396),
  hanle: site('Hanle', '汉勒', 32.78, 78.96, 4500),
  sahara: site('Sahara', '撒哈拉', 25, 10, 500),
  maunaLoa: site('Mauna Loa', '冒纳罗亚山', 19.5362, -155.5763, 3397),
  megantic: site('Mont Mégantic', '梅冈蒂克山', 45.455, -71.153, 1110),
  picDuMidi: site('Pic du Midi', '南日峰', 42.9364, 0.1428, 2877),
  maidanak: site('Maidanak', '迈达纳克', 38.6733, 66.8964, 2593),
  xinglong: site('Xinglong', '兴隆观测站', 40.4, 117.5, 960),
  nobeyama: site('Nobeyama', '野边山', 35.9333, 138.4833, 1350),
  barrow: site('Point Barrow', '巴罗角', 71.32, -156.61, 8),
  summit: site('Summit Station', '格陵兰峰顶站', 72.5962, -38.422, 3210),
  tiksi: site('Tiksi', '季克西', 71.5965, 128.8887, 19),
};

// Historical city viewpoints belong to their documented events. Use a
// geographically distributed set of observing sites for peaks without a curated site.
export const candidateSites = [
  sites.maunaLoa, sites.kittPeak, sites.flagstaff, sites.megantic, sites.laPalma,
  sites.picDuMidi, sites.sahara, sites.negev, sites.maidanak, sites.hanle,
  sites.xinglong, sites.nobeyama, sites.barrow, sites.summit, sites.tiksi,
];
