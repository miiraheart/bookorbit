import type { TextWorkerFile } from './book-text-reader';
import { extractLevelText, type LevelText } from './level-text';
import { serveTextWorker } from './text-worker-thread';

serveTextWorker<TextWorkerFile, LevelText>((data) => extractLevelText(data.absolutePath, data.foliateDir, data.limits));
