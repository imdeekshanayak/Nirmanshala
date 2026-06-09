module.exports = function (app) {

  require("./controllers/user.controller")(app);
  require("./controllers/article.controller")(app);
  require("./controllers/category.controller")(app);
  require("./controllers/tag.controller")(app);
  require("./controllers/media.controller")(app);
  require("./controllers/comment.controller")(app);
  require("./controllers/subscriber.controller")(app);
  require("./controllers/advertisement.controller")(app);
  require("./controllers/breakingNews.controller")(app);
  require("./controllers/analytics.controller")(app);

};