import { App } from "./ui/app";

(window as unknown as { __app: App }).__app = new App();
