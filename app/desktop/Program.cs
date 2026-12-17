using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net.Http;
using System.Runtime.Versioning;
using System.Security.Cryptography;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: TargetFramework(".NETFramework,Version=v4.7.2")]

namespace CollectiveIntelligence
{
    sealed class ComponentCheckResult
    {
        public bool Ok;
        public string BaseDirectory;
        public bool IsInstalled;
        public string ManifestPath;
        public bool ManifestPresent;
        public bool ManifestValid;
        public string Version;
        public string WebView2Version;
        public int CheckedCount;
        public List<string> MissingFiles = new List<string>();
        public List<string> CorruptedFiles = new List<string>();
        public string Summary;
    }

    static class ComponentChecker
    {
        static readonly string[] FallbackRequiredFiles = new string[]
        {
            "CollectiveIntelligence.exe.config",
            "Microsoft.Web.WebView2.Core.dll",
            "Microsoft.Web.WebView2.WinForms.dll",
            "WebView2Loader.dll",
            "application/node.exe",
            "application/package.json",
            "application/app/start.js",
            "application/app/server/index.js",
            "application/app/ui/server/dev-server.mjs",
            "application/app/ui/dist/index.html",
            "application/lib/extract.js",
            "application/lib/store.js",
            "application/lib/local-memory.js",
            "application/lib/twin/engine.js",
            "application/lib/twin/group.js",
            "application/lib/twin/desktop-pool.js",
            "application/lib/twin/shared-bus.js",
            "application/lib/twin/desktop-collab.js"
        };

        public static ComponentCheckResult Inspect(string baseDirectory, bool verifyHashes)
        {
            var result = new ComponentCheckResult();
            result.BaseDirectory = Path.GetFullPath(baseDirectory ?? AppDomain.CurrentDomain.BaseDirectory);
            result.IsInstalled = File.Exists(Path.Combine(result.BaseDirectory, "Uninstall.exe"));
            result.ManifestPath = Path.Combine(result.BaseDirectory, "component-manifest.json");
            result.ManifestPresent = File.Exists(result.ManifestPath);
            result.WebView2Version = DetectWebView2Version();

            var targets = new List<Dictionary<string, object>>();
            if (result.ManifestPresent)
            {
                try
                {
                    var serializer = new JavaScriptSerializer { MaxJsonLength = 10 * 1024 * 1024 };
                    var raw = serializer.DeserializeObject(File.ReadAllText(result.ManifestPath, Encoding.UTF8)) as Dictionary<string, object>;
                    if (raw != null)
                    {
                        object verObj;
                        if (raw.TryGetValue("version", out verObj) && verObj != null)
                            result.Version = verObj.ToString();
                        object reqObj;
                        if (raw.TryGetValue("requiredFiles", out reqObj))
                        {
                            var arr = reqObj as object[];
                            if (arr != null && arr.Length > 0)
                            {
                                foreach (var item in arr)
                                {
                                    var entry = item as Dictionary<string, object>;
                                    if (entry != null && entry.ContainsKey("path"))
                                        targets.Add(entry);
                                }
                                result.ManifestValid = targets.Count > 0;
                            }
                        }
                    }
                }
                catch (Exception)
                {
                    result.ManifestValid = false;
                }
            }

            if (!result.ManifestPresent)
            {
                result.MissingFiles.Add("component-manifest.json");
            }
            else if (!result.ManifestValid)
            {
                result.CorruptedFiles.Add("component-manifest.json");
            }

            if (targets.Count == 0)
            {
                foreach (var rel in FallbackRequiredFiles)
                {
                    var fallbackEntry = new Dictionary<string, object>();
                    fallbackEntry["path"] = rel;
                    targets.Add(fallbackEntry);
                }
            }

            foreach (var entry in targets)
            {
                string rel = Convert.ToString(entry["path"]);
                if (string.IsNullOrEmpty(rel)) continue;
                string fullPath = Path.Combine(result.BaseDirectory, rel.Replace('/', Path.DirectorySeparatorChar));
                result.CheckedCount++;
                if (!File.Exists(fullPath))
                {
                    result.MissingFiles.Add(rel);
                    continue;
                }
                try
                {
                    var info = new FileInfo(fullPath);
                    if (info.Length == 0)
                    {
                        result.CorruptedFiles.Add(rel + " (文件为空)");
                        continue;
                    }
                    object expectedSizeObj;
                    if (entry.TryGetValue("size", out expectedSizeObj) && expectedSizeObj != null)
                    {
                        long expectedSize = Convert.ToInt64(expectedSizeObj);
                        if (expectedSize > 0 && info.Length != expectedSize)
                        {
                            result.CorruptedFiles.Add(rel + " (大小不匹配)");
                            continue;
                        }
                    }
                    if (verifyHashes)
                    {
                        object expectedHashObj;
                        if (entry.TryGetValue("sha256", out expectedHashObj) && expectedHashObj != null)
                        {
                            string expectedHash = expectedHashObj.ToString();
                            if (!string.IsNullOrEmpty(expectedHash))
                            {
                                string actualHash = ComputeSha256(fullPath);
                                if (!String.Equals(actualHash, expectedHash, StringComparison.OrdinalIgnoreCase))
                                {
                                    result.CorruptedFiles.Add(rel + " (校验和不匹配)");
                                }
                            }
                        }
                    }
                }
                catch (Exception)
                {
                    result.CorruptedFiles.Add(rel + " (无法读取)");
                }
            }

            result.Ok = result.MissingFiles.Count == 0 && result.CorruptedFiles.Count == 0;
            result.Summary = FormatSummary(result);
            return result;
        }

        static string DetectWebView2Version()
        {
            try
            {
                return CoreWebView2Environment.GetAvailableBrowserVersionString();
            }
            catch (Exception)
            {
                return "";
            }
        }

        static string ComputeSha256(string path)
        {
            using (var sha = SHA256.Create())
            using (var stream = File.OpenRead(path))
            {
                byte[] hash = sha.ComputeHash(stream);
                var sb = new StringBuilder(hash.Length * 2);
                for (int i = 0; i < hash.Length; i++) sb.Append(hash[i].ToString("x2"));
                return sb.ToString();
            }
        }

        static string FormatSummary(ComponentCheckResult result)
        {
            if (result.Ok)
            {
                return "应用组件完整（共校验 " + result.CheckedCount + " 项）。";
            }

            int totalProblems = result.MissingFiles.Count + result.CorruptedFiles.Count;
            var sb = new StringBuilder();
            sb.Append("检测到应用组件缺失或损坏（共 " + totalProblems + " 项）。");
            if (result.IsInstalled)
            {
                sb.Append("请重新运行安装程序覆盖修复（不会删除您的角色与配置数据）。");
            }
            else
            {
                sb.Append("请勿单独移动主程序，保留完整便携版文件夹或重新解压后再试。");
            }

            if (result.MissingFiles.Count > 0)
            {
                sb.Append("\n缺失文件：");
                int limit = Math.Min(6, result.MissingFiles.Count);
                for (int i = 0; i < limit; i++)
                {
                    sb.Append("\n  - " + result.MissingFiles[i]);
                }
                if (result.MissingFiles.Count > limit)
                {
                    sb.Append("\n  … 等共 " + result.MissingFiles.Count + " 个缺失文件");
                }
            }

            if (result.CorruptedFiles.Count > 0)
            {
                sb.Append("\n异常文件：");
                int limit = Math.Min(6, result.CorruptedFiles.Count);
                for (int i = 0; i < limit; i++)
                {
                    sb.Append("\n  - " + result.CorruptedFiles[i]);
                }
                if (result.CorruptedFiles.Count > limit)
                {
                    sb.Append("\n  … 等共 " + result.CorruptedFiles.Count + " 个异常文件");
                }
            }

            sb.Append("\n程序目录：" + result.BaseDirectory);
            return sb.ToString();
        }
    }

    sealed class StartupDiagnostics
    {
        readonly object sync = new object();
        readonly Queue<string> backendLogs = new Queue<string>();
        readonly string logPath;
        readonly string dataDirectory;
        readonly string baseDirectory;
        readonly string mode;
        readonly int port;
        string lastError = "";
        string lastComponentSummary = "";

        public StartupDiagnostics(string dataDirectory, string mode, int port)
        {
            this.dataDirectory = dataDirectory;
            this.baseDirectory = Path.GetFullPath(AppDomain.CurrentDomain.BaseDirectory);
            this.mode = mode;
            this.port = port;
            this.logPath = ResolveLogPath(dataDirectory);
        }

        public string LogPath { get { return logPath; } }
        public string BaseDirectory { get { return baseDirectory; } }

        static string ResolveLogPath(string dataDir)
        {
            try
            {
                string dir = Path.Combine(dataDir, "logs");
                Directory.CreateDirectory(dir);
                string candidate = Path.Combine(dir, "desktop-startup.log");
                File.AppendAllText(candidate, "", Encoding.UTF8);
                return candidate;
            }
            catch (Exception)
            {
                string fallbackDir = Path.Combine(Path.GetTempPath(), "CollectiveIntelligence");
                try { Directory.CreateDirectory(fallbackDir); } catch (Exception) { }
                return Path.Combine(fallbackDir, "desktop-startup.log");
            }
        }

        public void ResetBackendLogs()
        {
            lock (sync)
            {
                backendLogs.Clear();
            }
        }

        public void RecordBackendOutput(string streamName, string line)
        {
            if (string.IsNullOrEmpty(line)) return;
            string entry = "[" + streamName + "] " + line;
            lock (sync)
            {
                if (backendLogs.Count >= 40) backendLogs.Dequeue();
                backendLogs.Enqueue(entry);
            }
            WriteLine(entry);
        }

        public void RecordComponentCheck(ComponentCheckResult check)
        {
            lastComponentSummary = check.Summary;
            WriteLine("[check] ok=" + check.Ok + " version=" + (check.Version ?? "unknown")
                + " checked=" + check.CheckedCount
                + " missing=" + check.MissingFiles.Count
                + " corrupted=" + check.CorruptedFiles.Count
                + " webview2=" + (string.IsNullOrEmpty(check.WebView2Version) ? "missing" : check.WebView2Version));
            if (!check.Ok)
            {
                WriteLine("[check-detail] " + check.Summary.Replace("\n", " | "));
            }
        }

        public void RecordEvent(string message)
        {
            WriteLine("[info] " + message);
        }

        public void RecordError(string message)
        {
            lastError = message ?? "";
            WriteLine("[error] " + lastError.Replace("\n", " | "));
        }

        public string GetLastBackendErrorLine()
        {
            lock (sync)
            {
                string last = null;
                foreach (var line in backendLogs)
                {
                    if (line.StartsWith("[stderr] ", StringComparison.Ordinal))
                    {
                        string content = line.Substring(9).Trim();
                        if (!string.IsNullOrEmpty(content)) last = content;
                    }
                }
                return last;
            }
        }

        public string BuildCopyableReport()
        {
            var sb = new StringBuilder();
            sb.AppendLine("=== Collective Intelligence Startup Diagnostics ===");
            sb.AppendLine("Time: " + DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss"));
            sb.AppendLine("Mode: " + mode + " | Port: " + port);
            sb.AppendLine("BaseDir: " + baseDirectory);
            sb.AppendLine("DataDir: " + dataDirectory);
            sb.AppendLine("LogPath: " + logPath);
            if (!string.IsNullOrEmpty(lastComponentSummary))
            {
                sb.AppendLine("Components: " + lastComponentSummary);
            }
            if (!string.IsNullOrEmpty(lastError))
            {
                sb.AppendLine("LastError: " + lastError);
            }
            lock (sync)
            {
                if (backendLogs.Count > 0)
                {
                    sb.AppendLine("--- Recent Backend Output ---");
                    foreach (var line in backendLogs) sb.AppendLine(line);
                }
            }
            return sb.ToString();
        }

        void WriteLine(string text)
        {
            try
            {
                File.AppendAllText(logPath, DateTime.Now.ToString("yyyy-MM-dd HH:mm:ss.fff") + " " + text + Environment.NewLine, Encoding.UTF8);
            }
            catch (Exception) { }
        }
    }

    static class Program
    {
        delegate bool EnumWindow(IntPtr window, IntPtr state);

        [System.Runtime.InteropServices.DllImport("user32.dll")]
        static extern bool EnumWindows(EnumWindow callback, IntPtr state);
        [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
        static extern IntPtr GetProp(IntPtr window, string key);
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        static extern bool SetForegroundWindow(IntPtr window);
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        static extern bool IsIconic(IntPtr window);
        [System.Runtime.InteropServices.DllImport("user32.dll")]
        static extern bool ShowWindowAsync(IntPtr window, int command);

        [STAThread]
        static void Main(string[] args)
        {
            bool diagnose = Array.IndexOf(args, "--diagnose") >= 0;
            string diagnoseOut = Option(args, "--diagnose-out");
            bool verifyHashes = Array.IndexOf(args, "--verify-hashes") >= 0 || diagnose || !string.IsNullOrEmpty(diagnoseOut);
            if (diagnose || !string.IsNullOrEmpty(diagnoseOut))
            {
                var check = ComponentChecker.Inspect(AppDomain.CurrentDomain.BaseDirectory, verifyHashes);
                var serializer = new JavaScriptSerializer { MaxJsonLength = 10 * 1024 * 1024 };
                string json = serializer.Serialize(check);
                if (!string.IsNullOrEmpty(diagnoseOut))
                {
                    string outPath = Path.GetFullPath(diagnoseOut);
                    string outDir = Path.GetDirectoryName(outPath);
                    if (!string.IsNullOrEmpty(outDir)) Directory.CreateDirectory(outDir);
                    File.WriteAllText(outPath, json + Environment.NewLine, new UTF8Encoding(false));
                }
                else
                {
                    try
                    {
                        using (var stdout = Console.OpenStandardOutput())
                        {
                            byte[] bytes = new UTF8Encoding(false).GetBytes(json + "\n");
                            stdout.Write(bytes, 0, bytes.Length);
                            stdout.Flush();
                        }
                    }
                    catch (IOException) { }
                }
                Environment.ExitCode = check.Ok ? 0 : 2;
                return;
            }

            Application.EnableVisualStyles();
            Application.SetCompatibleTextRenderingDefault(false);
            bool preview = Array.IndexOf(args, "--preview") >= 0;
            bool acceptance = Array.IndexOf(args, "--acceptance") >= 0;
            string title = preview ? "群体智能 · 模拟预览" : "群体智能";
            string profile = preview ? ".collective-intelligence-preview" :
                acceptance ? ".collective-intelligence-acceptance" : ".collective-intelligence";
            string home = Environment.GetFolderPath(Environment.SpecialFolder.UserProfile);
            string dataDirectory = Option(args, "--data-dir") ??
                Path.Combine(home, profile);
            int port;
            if (!int.TryParse(Option(args, "--port") ?? (preview || acceptance ? "46203" : "46205"), out port) || port < 1 || port > 65535)
            {
                MessageBox.Show("启动端口无效。", title, MessageBoxButtons.OK, MessageBoxIcon.Error);
                return;
            }
            bool first;
            using (var mutex = new Mutex(true, "Local\\CollectiveIntelligence-" + port, out first))
            {
                if (!first)
                {
                    string key = WindowProperty(port);
                    EnumWindows((window, state) =>
                    {
                        if (GetProp(window, key) == IntPtr.Zero) return true;
                        if (IsIconic(window)) ShowWindowAsync(window, 9);
                        SetForegroundWindow(window);
                        return false;
                    }, IntPtr.Zero);
                    return;
                }
                using (var form = new DesktopWindow(title, preview ? "mock" : "direct", port,
                    Path.GetFullPath(dataDirectory), Option(args, "--cache-dir")))
                    Application.Run(form);
            }
        }

        internal static string WindowProperty(int port)
        {
            return "CollectiveIntelligence.Workspace." + port;
        }

        static string Option(string[] args, string name)
        {
            int index = Array.IndexOf(args, name);
            return index >= 0 && index + 1 < args.Length ? args[index + 1] : null;
        }
    }

    sealed class DesktopWindow : Form
    {
        [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
        static extern bool SetProp(IntPtr window, string key, IntPtr value);
        [System.Runtime.InteropServices.DllImport("user32.dll", CharSet = System.Runtime.InteropServices.CharSet.Unicode)]
        static extern IntPtr RemoveProp(IntPtr window, string key);

        readonly WebView2 view = new WebView2();
        readonly StartupView loading = new StartupView();
        readonly Icon windowIcon = DesktopTheme.LoadIcon(32);
        readonly HttpClient client = new HttpClient(new HttpClientHandler { UseProxy = false, AllowAutoRedirect = false });
        readonly CancellationTokenSource stopping = new CancellationTokenSource();
        readonly System.Windows.Forms.Timer backendMonitor = new System.Windows.Forms.Timer { Interval = 4000 };
        readonly StartupDiagnostics diagnostics;
        readonly string mode;
        readonly string origin;
        readonly string dataDirectory;
        readonly string cacheDirectory;
        readonly int port;
        Process backend;
        volatile string backendError;
        bool webViewInitialized;
        bool starting;
        bool closing;
        bool allowClose;
        int recoveryFailures;

        public DesktopWindow(string title, string mode, int port, string dataDirectory, string cacheDirectory)
        {
            this.mode = mode;
            this.port = port;
            this.dataDirectory = dataDirectory;
            this.cacheDirectory = cacheDirectory;
            this.diagnostics = new StartupDiagnostics(dataDirectory, mode, port);
            origin = "http://127.0.0.1:" + port;
            client.Timeout = TimeSpan.FromMilliseconds(1500);
            Text = title;
            StartPosition = FormStartPosition.CenterScreen;
            AutoScaleDimensions = new SizeF(96f, 96f);
            AutoScaleMode = AutoScaleMode.Dpi;
            ClientSize = new Size(1260, 800);
            MinimumSize = new Size(520, 420);
            BackColor = DesktopTheme.Background;
            Icon = windowIcon;
            view.DefaultBackgroundColor = BackColor;
            view.Dock = DockStyle.Fill;
            Controls.Add(view);
            Controls.Add(loading);
            loading.BringToFront();
            loading.RetryRequested += HandleRetryRequested;
            loading.CopyDiagnosticsRequested += HandleCopyDiagnostics;
            loading.OpenFolderRequested += HandleOpenFolder;
            backendMonitor.Tick += RecoverBackend;
            Shown += StartApp;
            FormClosing += CloseApp;
        }

        protected override void OnHandleCreated(EventArgs args)
        {
            base.OnHandleCreated(args);
            DesktopTheme.ApplyCaption(Handle);
            SetProp(Handle, Program.WindowProperty(port), new IntPtr(1));
        }

        protected override void OnHandleDestroyed(EventArgs args)
        {
            RemoveProp(Handle, Program.WindowProperty(port));
            base.OnHandleDestroyed(args);
        }

        protected override void Dispose(bool disposing)
        {
            base.Dispose(disposing);
            if (disposing)
            {
                backendMonitor.Dispose();
                windowIcon.Dispose();
            }
        }

        async void StartApp(object sender, EventArgs args)
        {
            await StartAppFlow();
        }

        async void HandleRetryRequested(object sender, EventArgs args)
        {
            if (closing || starting) return;
            backendMonitor.Stop();
            loading.ResetLoading("正在重新检查组件并启动服务…");
            await StartAppFlow();
        }

        void HandleCopyDiagnostics(object sender, EventArgs args)
        {
            try
            {
                Clipboard.SetText(diagnostics.BuildCopyableReport());
                loading.MarkDiagnosticsCopied();
            }
            catch (Exception) { }
        }

        void HandleOpenFolder(object sender, EventArgs args)
        {
            string target = diagnostics.BaseDirectory;
            try
            {
                string logDir = Path.GetDirectoryName(diagnostics.LogPath);
                if (!string.IsNullOrEmpty(logDir) && Directory.Exists(logDir) && File.Exists(diagnostics.LogPath))
                    target = logDir;
                Process.Start(new ProcessStartInfo("explorer.exe", Quote(target)) { UseShellExecute = true });
            }
            catch (Exception) { }
        }

        async Task StartAppFlow()
        {
            if (closing || starting) return;
            starting = true;
            try
            {
                diagnostics.RecordEvent("Starting desktop app (mode=" + mode + ", port=" + port + ")");
                loading.ShowStatus("正在检查应用组件…");
                await StartBackend();
                if (closing) return;
                recoveryFailures = 0;
                backendMonitor.Interval = 4000;
                backendMonitor.Start();

                loading.ShowStatus("正在准备应用界面…");
                await EnsureWebViewReady();
                if (closing) return;

                loading.ShowStatus("正在加载工作台…");
                view.CoreWebView2.Navigate(origin + "/");
            }
            catch (Exception error)
            {
                if (closing) return;
                string heading = error.Message != null && error.Message.Contains("应用组件缺失") ? "应用组件缺失" : "启动失败";
                string detail = error.Message + "\n\n诊断日志：" + diagnostics.LogPath;
                diagnostics.RecordError(error.Message);
                loading.ShowError(heading, detail);
            }
            finally
            {
                starting = false;
            }
        }

        async Task EnsureWebViewReady()
        {
            if (webViewInitialized && view.CoreWebView2 != null) return;
            string viewData = cacheDirectory ?? Path.Combine(dataDirectory, "desktop-view");
            try { Directory.CreateDirectory(viewData); }
            catch (UnauthorizedAccessException)
            {
                if (cacheDirectory != null) throw;
                viewData = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "desktop-cache", mode);
                Directory.CreateDirectory(viewData);
            }
            try
            {
                view.CreationProperties = new CoreWebView2CreationProperties { UserDataFolder = viewData };
                await view.EnsureCoreWebView2Async();
            }
            catch (WebView2RuntimeNotFoundException)
            {
                throw new InvalidOperationException("未检测到 Microsoft Edge WebView2 运行时，请先安装 WebView2 Runtime 后重试。");
            }
            if (closing) return;
            var webView = view.CoreWebView2;
            webView.Settings.AreDevToolsEnabled = false;
            webView.Settings.AreDefaultContextMenusEnabled = false;
            webView.Settings.IsPasswordAutosaveEnabled = false;
            webView.Settings.IsGeneralAutofillEnabled = false;
            webView.NavigationStarting += (control, navigation) =>
            {
                if (IsLocal(navigation.Uri)) return;
                navigation.Cancel = true;
                if (navigation.IsUserInitiated) OpenExternal(navigation.Uri);
            };
            webView.NewWindowRequested += (control, window) =>
            {
                window.Handled = true;
                if (window.IsUserInitiated) OpenExternal(window.Uri);
            };
            webView.WebMessageReceived += (control, message) =>
            {
                if (!IsLocal(message.Source)) return;
                var command = message.TryGetWebMessageAsString();
                if (command == "ci:exit") Close();
                if (command == "ci:pick-folder") BeginInvoke(new Action(() =>
                {
                    using (var picker = new FolderBrowserDialog { Description = "选择包含角色人设的目录", ShowNewFolderButton = false })
                    {
                        if (picker.ShowDialog(this) == DialogResult.OK && !closing && IsLocal(webView.Source))
                            webView.PostWebMessageAsString("ci:folder:" + picker.SelectedPath);
                    }
                }));
            };
            webView.NavigationCompleted += (control, navigation) =>
            {
                if (closing) return;
                if (!navigation.IsSuccess)
                {
                    string message = "应用界面加载失败（" + navigation.WebErrorStatus + "）。请点击“重试启动”恢复。";
                    diagnostics.RecordError(message);
                    loading.ShowError("界面加载失败", message + "\n\n诊断日志：" + diagnostics.LogPath);
                    return;
                }
                loading.Visible = false;
                view.Focus();
            };
            webViewInitialized = true;
        }

        bool IsLocal(string url)
        {
            Uri parsed;
            return Uri.TryCreate(url, UriKind.Absolute, out parsed) &&
                String.Equals(parsed.GetLeftPart(UriPartial.Authority), origin, StringComparison.Ordinal);
        }

        static void OpenExternal(string url)
        {
            Uri parsed;
            if (!Uri.TryCreate(url, UriKind.Absolute, out parsed) ||
                (parsed.Scheme != Uri.UriSchemeHttp && parsed.Scheme != Uri.UriSchemeHttps)) return;
            try { Process.Start(new ProcessStartInfo(parsed.AbsoluteUri) { UseShellExecute = true }); }
            catch (System.ComponentModel.Win32Exception) { }
        }

        async Task<bool> IsReady()
        {
            try
            {
                using (var response = await client.GetAsync(origin + "/api/engine/setup", stopping.Token))
                {
                    if (!response.IsSuccessStatusCode) return false;
                    var details = new JavaScriptSerializer().Deserialize<Dictionary<string, object>>(
                        await response.Content.ReadAsStringAsync());
                    object actualMode, configuration;
                    if (!details.TryGetValue("mode", out actualMode) || (string)actualMode != mode ||
                        !details.TryGetValue("configPath", out configuration)) return false;
                    string expectedPath = Path.Combine(dataDirectory, mode == "mock" ? "dsh-home" : "model-providers.json");
                    return String.Equals(Path.GetFullPath((string)configuration), expectedPath, StringComparison.OrdinalIgnoreCase);
                }
            }
            catch (HttpRequestException) { return false; }
            catch (TaskCanceledException) { return false; }
            catch (ArgumentException) { return false; }
            catch (InvalidCastException) { return false; }
        }

        async void RecoverBackend(object sender, EventArgs args)
        {
            if (closing || starting || (backend != null && !backend.HasExited)) return;
            backendMonitor.Stop();
            try
            {
                diagnostics.RecordEvent("Backend exited unexpectedly; attempting recovery.");
                await StartBackend();
                recoveryFailures = 0;
                backendMonitor.Interval = 4000;
                if (!closing && loading.IsFailed && webViewInitialized && view.CoreWebView2 != null)
                {
                    loading.ResetLoading("本地服务已恢复，正在重新加载工作台…");
                    view.CoreWebView2.Navigate(origin + "/");
                }
            }
            catch (Exception error)
            {
                recoveryFailures++;
                diagnostics.RecordError("Recovery attempt #" + recoveryFailures + " failed: " + error.Message);
                if (!closing)
                {
                    backendMonitor.Interval = 15000;
                    if (recoveryFailures >= 2 || (error.Message != null && error.Message.Contains("应用组件缺失")))
                    {
                        string heading = error.Message != null && error.Message.Contains("应用组件缺失") ? "应用组件缺失" : "本地服务已中断";
                        loading.ShowError(heading, error.Message + "\n\n诊断日志：" + diagnostics.LogPath);
                    }
                }
            }
            finally
            {
                if (!closing) backendMonitor.Start();
            }
        }

        void StopAndDisposeBackend(Process process)
        {
            if (process == null) return;
            try
            {
                if (!process.HasExited)
                {
                    process.Kill();
                    process.WaitForExit(1500);
                }
            }
            catch (Exception) { }
            try { process.Dispose(); } catch (Exception) { }
        }

        async Task StartBackend()
        {
            if (backend != null && backend.HasExited)
            {
                backend.Dispose();
                backend = null;
            }
            if (await IsReady()) return;
            stopping.Token.ThrowIfCancellationRequested();

            var check = ComponentChecker.Inspect(AppDomain.CurrentDomain.BaseDirectory, false);
            diagnostics.RecordComponentCheck(check);
            if (!check.Ok)
                throw new InvalidOperationException(check.Summary);

            string app = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "application");
            string entry = Path.Combine(app, "app", "start.js");
            string node = Path.Combine(app, "node.exe");
            backendError = null;
            diagnostics.ResetBackendLogs();
            diagnostics.RecordEvent("Launching bundled Node: " + node);

            var started = Process.Start(new ProcessStartInfo(node,
                Quote(entry) + " --engine-mode " + mode + " --port " + port + " --data-dir " + Quote(dataDirectory))
            {
                WorkingDirectory = app,
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden,
            });
            backend = started;
            started.OutputDataReceived += (process, output) =>
            {
                if (output.Data == null) return;
                diagnostics.RecordBackendOutput("stdout", output.Data);
            };
            started.ErrorDataReceived += (process, output) =>
            {
                if (output.Data == null) return;
                diagnostics.RecordBackendOutput("stderr", output.Data);
                if (output.Data.Contains("EADDRINUSE"))
                    backendError = "工作区端口 " + port + " 已被其他程序占用，请关闭占用端口的程序后重试。";
                else if (output.Data.Contains("ERR_MODULE_NOT_FOUND"))
                    backendError = "后端模块缺失：" + output.Data.Trim() + "。请重新安装或完整解压。";
                else if (output.Data.Contains("请先构建前端"))
                    backendError = "前端界面文件缺失（application/app/ui/dist/index.html），请重新安装或完整解压。";
            };
            started.BeginOutputReadLine();
            started.BeginErrorReadLine();

            for (int attempt = 0; attempt < 80; attempt++)
            {
                stopping.Token.ThrowIfCancellationRequested();
                if (started.HasExited)
                {
                    started.WaitForExit();
                    string detailLine = diagnostics.GetLastBackendErrorLine();
                    string message = backendError
                        ?? (!string.IsNullOrEmpty(detailLine)
                            ? ("后端进程异常退出（退出码 " + started.ExitCode + "）：" + detailLine)
                            : ("后端进程退出，退出码 " + started.ExitCode + "。"));
                    backend = null;
                    started.Dispose();
                    throw new InvalidOperationException(message);
                }
                if (await IsReady()) return;
                await Task.Delay(150, stopping.Token);
            }

            backend = null;
            StopAndDisposeBackend(started);
            string tail = diagnostics.GetLastBackendErrorLine();
            throw new InvalidOperationException(string.IsNullOrEmpty(tail)
                ? ("本地服务启动超时（端口 " + port + "），请确认端口未被其他程序占用后重试。")
                : ("本地服务启动超时（端口 " + port + "）：" + tail));
        }

        static string Quote(string value)
        {
            // Windows paths cannot contain a quote; double trailing backslashes before the closing quote.
            string prefix = value.TrimEnd('\\');
            return "\"" + prefix + new string('\\', (value.Length - prefix.Length) * 2) + "\"";
        }

        async void CloseApp(object sender, FormClosingEventArgs args)
        {
            if (allowClose) return;
            args.Cancel = true;
            if (closing) return;
            closing = true;
            backendMonitor.Stop();
            stopping.Cancel();
            await Task.Yield();
            var owned = backend;
            backend = null;
            if (owned != null)
            {
                try
                {
                    if (!owned.HasExited)
                    {
                        using (var request = new HttpRequestMessage(HttpMethod.Post, origin + "/api/application/exit"))
                        {
                            request.Headers.TryAddWithoutValidation("Origin", origin);
                            request.Headers.Add("X-CI-Action", "exit");
                            using (await client.SendAsync(request)) { }
                        }
                    }
                }
                catch (HttpRequestException) { }
                catch (TaskCanceledException) { }
                await Task.Run(() =>
                {
                    if (!owned.WaitForExit(2000))
                    {
                        try { owned.Kill(); }
                        catch (InvalidOperationException) { }
                    }
                    owned.Dispose();
                });
            }
            view.Dispose();
            client.Dispose();
            stopping.Dispose();
            allowClose = true;
            Close();
        }
    }
}
