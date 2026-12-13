import 'dotenv/config';
import { app, port } from './app.js';

app.listen(port, () => {
  console.log(`Calendar service running on http://localhost:${port}`);
});
