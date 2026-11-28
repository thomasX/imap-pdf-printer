const { app, BrowserWindow, dialog } = require('electron');
const path = require('path');
const fs = require('fs');
const { startServer } = require('./app.js');

let mainWindow;

app.whenReady().then(async () => {
    try {
        const iconPath = path.join(__dirname, 'icon.png');
        const windowOptions = {
            width: 620,
            height: 820,
            show: true,
            autoHideMenuBar: true
        };

        if (fs.existsSync(iconPath)) {
            windowOptions.icon = iconPath;
        }

        mainWindow = new BrowserWindow(windowOptions);

        const port = await startServer({
            onShutdown: () => {
                if (mainWindow && !mainWindow.isDestroyed()) mainWindow.close();
                app.quit();
            },
            getPrinters: async () => {
                if (!mainWindow || mainWindow.isDestroyed()) return [];
                return await mainWindow.webContents.getPrintersAsync();
            },
            selectFolder: async () => {
                if (!mainWindow || mainWindow.isDestroyed()) return null;
                const result = await dialog.showOpenDialog(mainWindow, {
                    title: 'Zielordner für PDF-Ablage wählen',
                    properties: ['openDirectory', 'createDirectory']
                });
                if (result.canceled || result.filePaths.length === 0) return null;
                return result.filePaths[0];
            }
        });

        await mainWindow.loadURL(`http://127.0.0.1:${port}`);
    } catch (err) {
        dialog.showErrorBox('Startfehler', err.stack || err.message);
    }
});

app.on('window-all-closed', () => {
    app.quit();
});
