// Creates any tables that do not exist yet and enables Row Level Security on all of them.
// Safe to run at any time: it never drops or alters existing tables. The bot also does this on startup.
import { initDatabase, sequelize } from '../lib/database/connections';
import '../lib/database/models';

await initDatabase();
console.log(
  `Tables ready: ${Object.values(sequelize.models)
    .map((model) => model.getTableName())
    .join(', ')}`,
);
await sequelize.close();
