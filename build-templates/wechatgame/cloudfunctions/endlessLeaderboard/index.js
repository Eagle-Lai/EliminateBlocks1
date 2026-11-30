const cloud = require('wx-server-sdk');
const { handleLeaderboard } = require('./leaderboard');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

exports.main = event => handleLeaderboard(cloud.database(), cloud.getWXContext(), event);
