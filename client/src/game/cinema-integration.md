# Интеграция AmveraServerCinema в существующий проект

## Шаг 1 — Добавить геттеры в GameScene (scene.ts)

Класс AmveraServerCinema требует доступ к `THREE.Scene` и `THREE.Camera`.
`sceneObj` уже есть (строка 86), нужно добавить `cameraObj`:

```ts
// В классе GameScene, рядом с существующим get sceneObj():
get cameraObj(): THREE.Camera { return this.camera; }
```

## Шаг 2 — Добавить cinema в GameScene._tick()

В конце метода `_tick()` (после `this._css2d?.render(...)`) добавить:

```ts
// В _tick():
this._cinema?.update(this.playerPosition);
```

И объявить поле в классе:

```ts
// В теле класса GameScene:
private _cinema: import('./AmveraServerCinema').AmveraServerCinema | null = null;

// Публичный сеттер для инжекции снаружи:
setCinema(c: import('./AmveraServerCinema').AmveraServerCinema): void {
  this._cinema = c;
}
```

## Шаг 3 — Инициализация в game/index.ts

Вставить после создания `activeScene`:

```ts
import { AmveraServerCinema } from './AmveraServerCinema';

// После: activeScene = new GameScene(canvas, joystickZone, character);

const appEl = document.getElementById('app');
if (appEl && activeScene) {
  const cinema = new AmveraServerCinema(
    activeScene.sceneObj,   // THREE.Scene
    activeScene.cameraObj,  // THREE.Camera
    appEl,                  // HTMLElement — родитель CSS3D-слоя
  );

  // Инициализируем асинхронно (не блокируем старт игры)
  cinema.init().catch(err => {
    console.error('[Cinema] Не удалось инициализировать:', err);
  });

  // Регистрируем в GameScene для вызова update() в каждом кадре
  activeScene.setCinema(cinema);

  // Освобождаем ресурсы при выходе в меню
  const origOnBack = onBack;
  // (если onBack передаётся как параметр initGame — вызовите cinema.dispose() перед ним)
}
```
