import { Menu, BrowserWindow, shell, type MenuItemConstructorOptions } from 'electron';
import { basename } from 'node:path';
import { IPC, type MenuEvent, type UiTheme } from '@freecrawl/shared-types';
import { getMenuLabels, type MenuLang } from './menu-i18n.js';

function send(event: MenuEvent): void {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows()[0];
  win?.webContents.send(IPC.menuEvent, event);
}

/**
 * The product's name as users see it (the bundle name on macOS, the window
 * title). The macOS app menu uses it directly: `app.name` stays
 * package.json's workspace id `@freecrawl/desktop` on installs that predate
 * v1.1.8, because renaming the app moves its userData (see `index.ts`).
 */
export const PRODUCT_NAME = 'FreeCrawl SEO Tool';

export interface AppMenuHandlers {
  onOpenLogs: () => void;
  /** Open a second top-level window driving its own independent project. */
  onNewProjectWindow: () => void;
  /** Open an existing `.seoproject` file via dialog. */
  onOpenProject: () => void;
  /** Open a recent project by its absolute path. */
  onOpenRecent: (path: string) => void;
  /** Clear the recent-projects pref. */
  onClearRecent: () => void;
  /** Recently-opened/saved project paths, most recent first. May be empty. */
  recentProjects: readonly string[];
  /** Re-enable any "Don't show again" diagnostic dialogs the user dismissed. */
  onResetDiagnosticDialogs: () => void;
  /** Reveal the on-disk logs directory in the OS file manager. */
  onOpenLogsFolder: () => void;
  /**
   * Manual update check — fetches the latest GitHub release, compares
   * with `app.getVersion()`, and surfaces a native dialog (up-to-date /
   * update available with "Open release page" button / network error).
   */
  onCheckForUpdates: () => void;
  /** V2 Faz 2 — open the standalone Log File Analyzer window. */
  onOpenLogAnalyzer: () => void;
  /**
   * macOS Edit▸Copy dispatcher. On macOS the native menu's key
   * equivalent swallows Cmd+C before the renderer ever sees a keydown
   * — the exact opposite of Windows/Linux, where the page gets the key
   * first. So on macOS the Copy item is a custom click that lets the
   * host decide: project windows get a 'edit-copy' menu event (their
   * renderer tries the custom table-selection copy, then falls back to
   * native), auxiliary windows (Logs, Log Analyzer) get a plain
   * `webContents.copy()`.
   */
  onEditCopy: () => void;
  /** UI language for menu labels. Falls back to `en` when missing. */
  lang?: MenuLang;
  /** Active colour theme — which View ▸ Theme radio is checked. */
  theme: UiTheme;
  /** View ▸ Theme pick. Main persists it and fans it out to every window. */
  onSetTheme: (theme: UiTheme) => void;
}

export function buildAppMenu(handlers: AppMenuHandlers): Menu {
  const L = getMenuLabels(handlers.lang ?? 'en');
  const recentSubmenu: MenuItemConstructorOptions[] =
    handlers.recentProjects.length === 0
      ? [{ label: L.emptyRecent, enabled: false }]
      : [
          ...handlers.recentProjects.slice(0, 10).map<MenuItemConstructorOptions>((p) => ({
            label: `${basename(p)}  —  ${p}`,
            click: () => handlers.onOpenRecent(p),
          })),
          { type: 'separator' as const },
          { label: L.clearRecent, click: () => handlers.onClearRecent() },
        ];
  const isMac = process.platform === 'darwin';

  const template: MenuItemConstructorOptions[] = [
    ...(isMac
      ? ([
          {
            label: PRODUCT_NAME,
            submenu: [
              { role: 'about' as const, label: L.appMenuAbout.replace('{name}', PRODUCT_NAME) },
              { type: 'separator' as const },
              { role: 'services' as const, label: L.appMenuServices },
              { type: 'separator' as const },
              { role: 'hide' as const, label: L.appMenuHide.replace('{name}', PRODUCT_NAME) },
              { role: 'hideOthers' as const, label: L.appMenuHideOthers },
              { role: 'unhide' as const, label: L.appMenuShowAll },
              { type: 'separator' as const },
              { role: 'quit' as const, label: L.appMenuQuit.replace('{name}', PRODUCT_NAME) },
            ],
          },
        ] as MenuItemConstructorOptions[])
      : []),
    {
      label: L.file,
      submenu: [
        { label: L.newProject, accelerator: 'CmdOrCtrl+N', click: () => send('new-project') },
        {
          label: L.newProjectWindow,
          accelerator: 'CmdOrCtrl+Shift+N',
          click: () => handlers.onNewProjectWindow(),
        },
        {
          label: L.openProject,
          accelerator: 'CmdOrCtrl+O',
          click: () => handlers.onOpenProject(),
        },
        { label: L.openRecent, submenu: recentSubmenu },
        { label: L.manageProjects, click: () => send('manage-projects') },
        { label: L.clearCrawlData, click: () => send('clear-crawl') },
        { type: 'separator' },
        {
          label: L.exportAs,
          accelerator: 'CmdOrCtrl+E',
          click: () => send('export-as'),
        },
        {
          label: L.generateSitemap,
          submenu: [
            { label: L.sitemapStandard, click: () => send('generate-sitemap') },
            { label: L.sitemapImages, click: () => send('generate-sitemap-images') },
            { label: L.sitemapHreflang, click: () => send('generate-sitemap-hreflang') },
            { label: L.sitemapNews, click: () => send('generate-sitemap-news') },
            { label: L.sitemapVideo, click: () => send('generate-sitemap-video') },
          ],
        },
        {
          label: L.exportHtmlReport,
          click: () => send('export-html-report'),
        },
        {
          label: L.exportPdfReport,
          click: () => send('export-pdf-report'),
        },
        {
          label: L.exportIssues,
          click: () => send('export-issues'),
        },
        {
          label: L.exportSeoAudit,
          click: () => send('export-seo-audit'),
        },
        {
          label: L.bulkExport,
          click: () => send('export-bulk'),
        },
        {
          label: L.exportMarkdown,
          click: () => send('export-markdown'),
        },
        {
          label: L.exportSheets,
          click: () => send('export-sheets'),
        },
        {
          label: L.exportBigquery,
          click: () => send('export-bigquery'),
        },
        { type: 'separator' },
        {
          label: L.compareWith,
          click: () => send('compare-with-project'),
        },
        {
          label: L.compareWithPrevious,
          click: () => send('compare-with-previous'),
        },
        {
          label: L.scheduledCrawl,
          toolTip: L.scheduledCrawlTooltip,
          click: () => send('open-scheduled-crawl'),
        },
        {
          label: L.saveProject,
          accelerator: 'CmdOrCtrl+S',
          click: () => send('save-project'),
        },
        {
          label: L.saveProjectAs,
          accelerator: 'CmdOrCtrl+Shift+S',
          click: () => send('save-project-as'),
        },
        {
          label: L.saveProjectEncrypted,
          toolTip: L.saveProjectEncryptedTooltip,
          click: () => send('save-project-encrypted'),
        },
        {
          label: L.openProjectEncrypted,
          toolTip: L.openProjectEncryptedTooltip,
          click: () => send('open-project-encrypted'),
        },
        { type: 'separator' },
        {
          label: L.settings,
          accelerator: 'CmdOrCtrl+,',
          click: () => send('open-settings'),
        },
        { type: 'separator' },
        isMac
          ? { role: 'close', label: L.windowClose }
          : { role: 'quit', label: process.platform === 'win32' ? L.fileExit : L.fileQuit },
      ],
    },
    // Windows/Linux keep the stock role — there the renderer receives
    // Ctrl+C keydown BEFORE any menu accelerator, so the app's custom
    // table-copy handlers work with zero interception. On macOS the
    // native menu's key equivalent fires FIRST and the page never sees
    // Cmd+C, so Copy must be a custom item that routes through
    // `onEditCopy` (custom table copy → native copy fallback). Every
    // other edit command keeps its native role.
    isMac
      ? {
          label: L.edit,
          submenu: [
            { role: 'undo' as const, label: L.editUndo },
            { role: 'redo' as const, label: L.editRedo },
            { type: 'separator' as const },
            { role: 'cut' as const, label: L.editCut },
            {
              label: L.copy,
              accelerator: 'CmdOrCtrl+C',
              click: () => handlers.onEditCopy(),
            },
            { role: 'paste' as const, label: L.editPaste },
            { role: 'pasteAndMatchStyle' as const, label: L.editPasteAndMatchStyle },
            { role: 'delete' as const, label: L.editDelete },
            { role: 'selectAll' as const, label: L.editSelectAll },
          ],
        }
      : {
          // The stock `editMenu` role's items, spelled out so they can
          // carry translated labels (the role would render them English).
          label: L.edit,
          submenu: [
            { role: 'undo' as const, label: L.editUndo },
            { role: 'redo' as const, label: L.editRedo },
            { type: 'separator' as const },
            { role: 'cut' as const, label: L.editCut },
            { role: 'copy' as const, label: L.copy },
            { role: 'paste' as const, label: L.editPaste },
            { role: 'delete' as const, label: L.editDelete },
            { type: 'separator' as const },
            { role: 'selectAll' as const, label: L.editSelectAll },
          ],
        },
    {
      label: L.view,
      submenu: [
        {
          label: L.overviewSidebar,
          accelerator: 'CmdOrCtrl+B',
          click: () => send('toggle-sidebar'),
        },
        {
          label: L.detailPanel,
          accelerator: 'CmdOrCtrl+D',
          click: () => send('toggle-detail-panel'),
        },
        { type: 'separator' },
        {
          label: L.theme,
          submenu: [
            {
              label: L.themeDark,
              type: 'radio',
              checked: handlers.theme === 'dark',
              click: () => handlers.onSetTheme('dark'),
            },
            {
              label: L.themeLight,
              type: 'radio',
              checked: handlers.theme === 'light',
              click: () => handlers.onSetTheme('light'),
            },
          ],
        },
        { type: 'separator' },
        { role: 'reload', label: L.viewReload, accelerator: 'CmdOrCtrl+Shift+R' },
        { type: 'separator' },
        { role: 'resetZoom', label: L.viewActualSize },
        { role: 'zoomIn', label: L.viewZoomIn },
        { role: 'zoomOut', label: L.viewZoomOut },
        { type: 'separator' },
        { role: 'togglefullscreen', label: L.fullscreen },
      ],
    },
    {
      label: L.visualization,
      submenu: [
        {
          label: L.openVisualizationWindow,
          accelerator: 'CmdOrCtrl+G',
          click: () => send('open-visualization'),
        },
      ],
    },
    {
      label: L.reports,
      submenu: [
        {
          label: L.reportsItem,
          accelerator: 'CmdOrCtrl+R',
          click: () => send('open-reports'),
        },
      ],
    },
    {
      label: L.logAnalyzer,
      submenu: [
        {
          label: L.openLogAnalyzerWindow,
          toolTip: L.openLogAnalyzerWindowTooltip,
          click: () => handlers.onOpenLogAnalyzer(),
        },
      ],
    },
    // The stock `windowMenu` role's items with translated labels. On macOS
    // the `window` role still makes this the app's Windows menu, so the
    // system appends the open-window list and its own items to it.
    isMac
      ? {
          label: L.window,
          role: 'window' as const,
          submenu: [
            { role: 'minimize' as const, label: L.windowMinimize },
            { role: 'zoom' as const, label: L.windowZoom },
            { type: 'separator' as const },
            { role: 'front' as const, label: L.windowBringAllToFront },
          ],
        }
      : {
          label: L.window,
          submenu: [
            { role: 'minimize' as const, label: L.windowMinimize },
            { role: 'close' as const, label: L.windowClose },
          ],
        },
    {
      label: L.help,
      submenu: [
        {
          label: L.documentation,
          click: () => void shell.openExternal('https://github.com/kemalai/FreeCrawl-SEO-Tool'),
        },
        { type: 'separator' },
        {
          label: L.showLogs,
          accelerator: 'CmdOrCtrl+L',
          click: () => handlers.onOpenLogs(),
        },
        {
          label: L.openLogsFolder,
          toolTip: L.openLogsFolderTooltip,
          click: () => handlers.onOpenLogsFolder(),
        },
        {
          label: L.robotsTester,
          click: () => send('open-robots-tester'),
        },
        {
          label: L.sitemapValidator,
          click: () => send('open-sitemap-validator'),
        },
        { type: 'separator' },
        {
          label: L.resetDiagnostics,
          toolTip: L.resetDiagnosticsTooltip,
          click: () => handlers.onResetDiagnosticDialogs(),
        },
        { type: 'separator' },
        {
          label: L.deleteDomainData,
          toolTip: L.deleteDomainDataTooltip,
          click: () => send('delete-domain-data'),
        },
        {
          label: L.clearAllData,
          toolTip: L.clearAllDataTooltip,
          click: () => send('clear-all-data'),
        },
        { type: 'separator' },
        {
          label: L.checkForUpdates,
          toolTip: L.checkForUpdatesTooltip,
          click: () => handlers.onCheckForUpdates(),
        },
        { type: 'separator' },
        {
          label: L.about,
          click: () => void shell.openExternal('https://freecrawl.net/'),
        },
      ],
    },
  ];

  return Menu.buildFromTemplate(template);
}
