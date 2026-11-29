import './styles.css';
import { mountApp } from './ui/app';
import { Store } from './loom/store';

const root = document.getElementById('app');
if (!root) {
  throw new Error('挂载点 #app 不存在');
}

const store = new Store();
mountApp(root, store);
