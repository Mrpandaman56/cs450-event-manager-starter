import 'dotenv/config';
import { app, port } from './app.js';
import { runNotificationWorker } from './worker.js';

app.listen(port, () => {
  console.log(`Notification service running on http://localhost:${port}`);
});

void runNotificationWorker();
