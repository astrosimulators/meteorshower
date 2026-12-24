// SPDX-License-Identifier: AGPL-3.0-only
// Input cd/m² and linear scene Y at daylight weights 0, 0.5 and 1.
// Reference grey 2.5 cd/m². Checked against native and GPU implementations.
export const exposureSamples = [
  [.00025, .004922722109002722, .002606005913329781, .0002892897176568391],
  [.05, .05868807598822644, .03582300717272518, .012957938357223924],
  [2.5, .19441606045780394, .18720803022890198, .18],
  [1000, .5679477602251343, .7552443588513151, .9425409574774959],
];
