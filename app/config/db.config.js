const mongoose = require('mongoose')
const express = require('express')
module.exports = (app)=>{

    mongoose
    .connect(
      "mongodb+srv://ndeeksha1904_db_user:07PLiwxleed0gA9Z@cluster0.o1ofpc9.mongodb.net/nirmanshala"
      
    )
    .then(() => {
      console.log("MongoDB connection successful");
    })
    .catch((err) => {
      console.error("Error connecting to MongoDB:", err);
    });}