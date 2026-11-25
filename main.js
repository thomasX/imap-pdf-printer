const { app, BrowserWindow } = require('electron');
const { startServer } = require('./app.js');

let mainWindow = null;

app.whenReady().then(async () => {
    const port = await startServer(() => {
        if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.close();
        }
        app.quit();
    });

    mainWindow = new BrowserWindow({
        width: 620,
        height: 780,
        autoHideMenuBar: true,
        webPreferences: {
            nodeIntegration: false,
            contextIsolation: true
        }
    });

    mainWindow.loadURL(`http://127.0.0.1:${port}`);

    mainWindow.on('closed', () => {
        mainWindow = null;
    });
});

app.on('window-all-closed', () => {
    app.quit();
});
