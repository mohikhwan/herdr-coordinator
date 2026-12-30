// What moves in each scene of the robot, and how; art/crew.py writes this, with its pictures. See busy.js.
export const SIZE = [60, 56];
export const SMOKE = [[14.6, 23.4, 1.3], [13.2, 19.8, 1.7], [14.8, 16, 2.1], [12.6, 11.8, 2.5], [14.4, 7.6, 2.9], [12, 3.8, 3.2]];
export const SCENES = {
  "dig": {"period": 1500, "layers": [{}, {"show": [0.0, 0.2]}, {"show": [0.2, 0.4]}, {"show": [0.4, 0.6]}, {"show": [0.6, 0.8]}, {"show": [0.8, 1.0]}, {"show": [0.82, 1]}]},
  "build": {"period": 1500, "layers": [{}, {"show": [0.5, 1], "times": 2}, {"top": [0, 7.776], "show": [0, 0.5], "times": 2}, {"top": [0, 7.776]}]},
  "paint": {"period": 1700, "layers": [{}, {"top": [0, 10.368]}]},
  "measure": {"period": 2200, "layers": [{}, {"clip": [36.02, 51.46]}, {"left": [15.432, 0], "top": [8.91, 0]}, {}]},
  "saw": {"period": 900, "layers": [{}, {}, {"show": [0, 0.5]}, {"show": [0.5, 1]}, {"left": [2.806, -2.806], "top": [-1.62, 1.62]}]},
  "rest": {"period": 0, "layers": [{}]},
};
