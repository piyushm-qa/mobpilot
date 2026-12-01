const runCrons = () => {
  try {
    // Scheduled sync cron job functions

    console.log("✅ All cron jobs initialized successfully");
  } catch (error) {
    console.log("Something went wrong with crons ", error);
  }
};

runCrons();
