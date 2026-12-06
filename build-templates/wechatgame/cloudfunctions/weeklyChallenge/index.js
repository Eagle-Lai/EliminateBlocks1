const cloud = require('wx-server-sdk');
const { invokeWeekly } = require('./leaderboard.js');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });
exports.main = event => invokeWeekly(cloud.database(), cloud.getWXContext(), event);
