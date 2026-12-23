// Electron's default macOS menu, but with the product name. app.name is the
// package name ("open-api-client") and must stay so: the data folder and the
// keychain item are named after it.
function macMenu(name, openSettings) {
  return [
    {
      role: "appMenu",
      submenu: [
        { role: "about", label: "About " + name },
        { type: "separator" },
        { label: "Settings…", accelerator: "Command+,", click: openSettings },
        { type: "separator" },
        { role: "services" },
        { type: "separator" },
        { role: "hide", label: "Hide " + name },
        { role: "hideOthers" },
        { role: "unhide" },
        { type: "separator" },
        { role: "quit", label: "Quit " + name },
      ],
    },
    { role: "fileMenu" },
    { role: "editMenu" },
    { role: "viewMenu" },
    { role: "windowMenu" },
  ];
}
module.exports = { macMenu };
