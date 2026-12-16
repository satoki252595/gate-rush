// Entry point: the real Three.js renderer + the game controller.
import { boot } from './game/controller';
import { GameRenderer } from './render/renderer';
import type { RendererLike } from './game/types';

boot((canvas) => new GameRenderer(canvas) as unknown as RendererLike);
