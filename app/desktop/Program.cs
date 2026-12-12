using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Drawing;
using System.IO;
using System.Net.Http;
using System.Runtime.Versioning;
using System.Threading;
using System.Threading.Tasks;
using System.Web.Script.Serialization;
using System.Windows.Forms;
using Microsoft.Web.WebView2.Core;
using Microsoft.Web.WebView2.WinForms;

[assembly: TargetFramework(".NETFramework,Version=v4.7.2")]

namespace CollectiveIntelligence
{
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
        readonly string mode;
        readonly string origin;
        readonly string dataDirectory;
        readonly string cacheDirectory;
        readonly int port;
        Process backend;
        volatile string backendError;
        bool closing;
        bool allowClose;

        public DesktopWindow(string title, string mode, int port, string dataDirectory, string cacheDirectory)
        {
            this.mode = mode;
            this.port = port;
            this.dataDirectory = dataDirectory;
            this.cacheDirectory = cacheDirectory;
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
            try
            {
                await StartBackend();
                if (closing) return;
                backendMonitor.Start();
                loading.ShowStatus("正在准备应用界面…");
                string viewData = cacheDirectory ?? Path.Combine(dataDirectory, "desktop-view");
                try { Directory.CreateDirectory(viewData); }
                catch (UnauthorizedAccessException)
                {
                    if (cacheDirectory != null) throw;
                    viewData = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "desktop-cache", mode);
                    Directory.CreateDirectory(viewData);
                }
                view.CreationProperties = new CoreWebView2CreationProperties { UserDataFolder = viewData };
                await view.EnsureCoreWebView2Async();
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
                        loading.ShowError("应用界面加载失败（" + navigation.WebErrorStatus + "）。请重新打开此窗口。");
                        return;
                    }
                    loading.Visible = false;
                    view.Focus();
                };
                loading.ShowStatus("正在加载工作台…");
                webView.Navigate(origin + "/");
            }
            catch (Exception error)
            {
                if (closing) return;
                loading.ShowError(error.Message);
            }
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
            if (closing || (backend != null && !backend.HasExited)) return;
            backendMonitor.Stop();
            try
            {
                await StartBackend();
                backendMonitor.Interval = 4000;
            }
            catch (Exception)
            {
                if (!closing) backendMonitor.Interval = 15000;
            }
            finally
            {
                if (!closing) backendMonitor.Start();
            }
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
            string app = Path.Combine(AppDomain.CurrentDomain.BaseDirectory, "application");
            string entry = Path.Combine(app, "app", "start.js");
            string node = Path.Combine(app, "node.exe");
            if (!File.Exists(node) || !File.Exists(entry))
                throw new InvalidOperationException("应用组件缺失，请保留整个便携版文件夹。");
            backendError = null;
            backend = Process.Start(new ProcessStartInfo(node,
                Quote(entry) + " --engine-mode " + mode + " --port " + port + " --data-dir " + Quote(dataDirectory))
            {
                WorkingDirectory = app,
                UseShellExecute = false,
                RedirectStandardOutput = true,
                RedirectStandardError = true,
                CreateNoWindow = true,
                WindowStyle = ProcessWindowStyle.Hidden,
            });
            backend.OutputDataReceived += (process, output) => { };
            backend.ErrorDataReceived += (process, output) =>
            {
                if (output.Data == null) return;
                if (output.Data.Contains("EADDRINUSE")) backendError = "工作区端口已被占用。";
                else if (output.Data.Contains("ERR_MODULE_NOT_FOUND")) backendError = "程序缺少后端模块。";
            };
            backend.BeginOutputReadLine();
            backend.BeginErrorReadLine();
            for (int attempt = 0; attempt < 35; attempt++)
            {
                stopping.Token.ThrowIfCancellationRequested();
                if (backend.HasExited)
                {
                    backend.WaitForExit();
                    throw new InvalidOperationException(backendError ?? ("后端进程退出，退出码 " + backend.ExitCode + "。"));
                }
                if (await IsReady()) return;
                await Task.Delay(150, stopping.Token);
            }
            throw new InvalidOperationException("本地服务未启动，请确认当前工作区端口未被其他程序占用。");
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
