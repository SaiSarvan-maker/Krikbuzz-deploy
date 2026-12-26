import { spawn } from 'node:child_process';

const backend = spawn('npm', ['run', 'dev:backend'], { stdio: 'inherit', shell: true });
const frontend = spawn('npm', ['run', 'dev:frontend'], { stdio: 'inherit', shell: true });
const stop = () => {
  backend.kill();
  frontend.kill();
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
