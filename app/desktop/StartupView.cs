using System;
using System.Diagnostics;
using System.Drawing;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;

namespace CollectiveIntelligence
{
    static class DesktopTheme
    {
        public static readonly Color Background = Color.FromArgb(21, 21, 23);
        public static readonly Color Surface = Color.FromArgb(32, 34, 41);
        public static readonly Color Border = Color.FromArgb(58, 62, 74);
        public static readonly Color Title = Color.FromArgb(249, 250, 251);
        public static readonly Color Text = Color.FromArgb(173, 178, 184);
        public static readonly Color Error = Color.FromArgb(255, 171, 156);
        public static readonly Color Accent = Color.FromArgb(122, 170, 255);

        [DllImport("dwmapi.dll")]
        static extern int DwmSetWindowAttribute(IntPtr window, int attribute, ref int value, int size);

        public static void ApplyCaption(IntPtr window)
        {
            if (SystemInformation.HighContrast) return;
            const int immersiveDarkMode = 20;
            const int borderColor = 34;
            const int captionColor = 35;
            const int textColor = 36;
            SetAttribute(window, immersiveDarkMode, 1);
            SetAttribute(window, captionColor, ColorTranslator.ToWin32(Color.FromArgb(25, 25, 29)));
            SetAttribute(window, borderColor, ColorTranslator.ToWin32(Color.FromArgb(54, 56, 64)));
            SetAttribute(window, textColor, ColorTranslator.ToWin32(Title));
        }

        static void SetAttribute(IntPtr window, int key, int value)
        {
            DwmSetWindowAttribute(window, key, ref value, sizeof(int));
        }

        public static Icon LoadIcon(int size)
        {
            using (var resource = Assembly.GetExecutingAssembly().GetManifestResourceStream("CollectiveIntelligence.BrandIcon"))
                return new Icon(resource, size, size);
        }
    }

    sealed class StartupView : Panel
    {
        readonly Label brand = new Label();
        readonly Label status = new Label();
        readonly TextBox detail = new TextBox();
        readonly Button retryButton = new Button();
        readonly Button copyButton = new Button();
        readonly Button folderButton = new Button();
        readonly Font brandFont = new Font("Microsoft YaHei UI", 20f, FontStyle.Bold);
        readonly Font statusFont = new Font("Microsoft YaHei UI", 10f);
        readonly Font detailFont = new Font("Microsoft YaHei UI", 9.5f);
        readonly Font buttonFont = new Font("Microsoft YaHei UI", 9.5f);
        readonly Icon mark = DesktopTheme.LoadIcon(128);
        readonly Timer timer = new Timer { Interval = 33 };
        readonly Stopwatch animation = new Stopwatch();
        Rectangle iconBounds;
        Rectangle progressBounds;
        bool failed;

        public event EventHandler RetryRequested;
        public event EventHandler CopyDiagnosticsRequested;
        public event EventHandler OpenFolderRequested;

        public StartupView()
        {
            DoubleBuffered = true;
            Dock = DockStyle.Fill;
            BackColor = DesktopTheme.Background;
            InitializeLabel(brand, "群体智能", brandFont, DesktopTheme.Title);
            InitializeLabel(status, "正在启动本地服务…", statusFont, DesktopTheme.Text);
            status.AccessibleName = "启动状态";

            detail.Multiline = true;
            detail.ReadOnly = true;
            detail.WordWrap = true;
            detail.BorderStyle = BorderStyle.FixedSingle;
            detail.ScrollBars = ScrollBars.Vertical;
            detail.BackColor = DesktopTheme.Surface;
            detail.ForeColor = DesktopTheme.Text;
            detail.Font = detailFont;
            detail.Visible = false;
            detail.TabStop = false;
            Controls.Add(detail);

            InitializeButton(retryButton, "重试启动", true);
            InitializeButton(copyButton, "复制诊断", false);
            InitializeButton(folderButton, "打开目录", false);
            retryButton.Click += (sender, args) =>
            {
                var handler = RetryRequested;
                if (handler != null) handler(this, EventArgs.Empty);
            };
            copyButton.Click += (sender, args) =>
            {
                var handler = CopyDiagnosticsRequested;
                if (handler != null) handler(this, EventArgs.Empty);
            };
            folderButton.Click += (sender, args) =>
            {
                var handler = OpenFolderRequested;
                if (handler != null) handler(this, EventArgs.Empty);
            };

            timer.Tick += (sender, args) => Invalidate(progressBounds);
            VisibleChanged += (sender, args) =>
            {
                timer.Enabled = Visible && !failed && SystemInformation.IsMenuAnimationEnabled;
                if (timer.Enabled) animation.Restart();
            };
        }

        void InitializeLabel(Label label, string value, Font font, Color color)
        {
            label.Text = value;
            label.Font = font;
            label.ForeColor = color;
            label.TextAlign = ContentAlignment.MiddleCenter;
            Controls.Add(label);
        }

        void InitializeButton(Button button, string text, bool primary)
        {
            button.Text = text;
            button.Font = buttonFont;
            button.FlatStyle = FlatStyle.Flat;
            button.BackColor = primary ? Color.FromArgb(46, 77, 134) : DesktopTheme.Surface;
            button.ForeColor = DesktopTheme.Title;
            button.FlatAppearance.BorderColor = primary ? DesktopTheme.Accent : DesktopTheme.Border;
            button.FlatAppearance.BorderSize = 1;
            button.Cursor = Cursors.Hand;
            button.Visible = false;
            Controls.Add(button);
        }

        public bool IsFailed
        {
            get { return failed; }
        }

        public void ShowStatus(string message)
        {
            if (failed) ResetLoading(message);
            else status.Text = message;
        }

        public void ResetLoading(string message)
        {
            failed = false;
            status.ForeColor = DesktopTheme.Text;
            status.Text = message;
            detail.Visible = false;
            retryButton.Visible = false;
            copyButton.Visible = false;
            folderButton.Visible = false;
            copyButton.Text = "复制诊断";
            Visible = true;
            BringToFront();
            timer.Enabled = SystemInformation.IsMenuAnimationEnabled;
            if (timer.Enabled) animation.Restart();
            PerformLayout();
            Invalidate();
        }

        public void ShowError(string message)
        {
            ShowError("启动失败", message);
        }

        public void ShowError(string heading, string message)
        {
            failed = true;
            timer.Stop();
            status.ForeColor = DesktopTheme.Error;
            status.Text = string.IsNullOrEmpty(heading) ? "启动失败" : heading;
            detail.Text = (message ?? "").Replace("\r\n", "\n").Replace("\n", Environment.NewLine);
            detail.SelectionStart = 0;
            detail.SelectionLength = 0;
            detail.Visible = true;
            retryButton.Visible = true;
            copyButton.Visible = true;
            folderButton.Visible = true;
            copyButton.Text = "复制诊断";
            Visible = true;
            BringToFront();
            PerformLayout();
            Invalidate();
        }

        public void MarkDiagnosticsCopied()
        {
            copyButton.Text = "已复制";
        }

        protected override void OnLayout(LayoutEventArgs args)
        {
            base.OnLayout(args);
            int width = Math.Min(Dip(560), Math.Max(1, ClientSize.Width - Dip(40)));
            int iconSize = Dip(58);
            int brandHeight = Dip(39);
            int statusHeight = Dip(25);
            int detailHeight = 0;
            int buttonRowHeight = failed ? Dip(34) : 0;
            if (failed)
            {
                int maxDetail = Math.Max(Dip(110), Math.Min(Dip(220), ClientSize.Height - Dip(260)));
                var flags = TextFormatFlags.WordBreak | TextFormatFlags.TextBoxControl | TextFormatFlags.NoPadding;
                int measured = TextRenderer.MeasureText(detail.Text, detail.Font,
                    new Size(Math.Max(1, width - Dip(20)), maxDetail), flags).Height + Dip(18);
                detailHeight = Math.Max(Dip(92), Math.Min(maxDetail, measured));
            }
            int footer = failed ? Dip(12) + detailHeight + Dip(14) + buttonRowHeight : Dip(17) + Dip(3);
            int height = iconSize + Dip(18) + brandHeight + Dip(5) + statusHeight + footer;
            int top = Math.Max(Dip(16), (ClientSize.Height - height) / 2 - Dip(10));
            int left = (ClientSize.Width - width) / 2;
            iconBounds = Centered(top, iconSize, iconSize);
            top = iconBounds.Bottom + Dip(18);
            brand.SetBounds(left, top, width, brandHeight);
            top = brand.Bottom + Dip(5);
            status.SetBounds(left, top, width, statusHeight);
            if (failed)
            {
                detail.SetBounds(left, status.Bottom + Dip(12), width, detailHeight);
                int buttonGap = Dip(10);
                int buttonWidth = Math.Min(Dip(112), Math.Max(Dip(82), (width - buttonGap * 2) / 3));
                int totalButtonsWidth = buttonWidth * 3 + buttonGap * 2;
                int btnLeft = (ClientSize.Width - totalButtonsWidth) / 2;
                int btnTop = detail.Bottom + Dip(14);
                retryButton.SetBounds(btnLeft, btnTop, buttonWidth, buttonRowHeight);
                copyButton.SetBounds(btnLeft + buttonWidth + buttonGap, btnTop, buttonWidth, buttonRowHeight);
                folderButton.SetBounds(btnLeft + (buttonWidth + buttonGap) * 2, btnTop, buttonWidth, buttonRowHeight);
            }
            progressBounds = failed ? Rectangle.Empty : Centered(status.Bottom + Dip(17), Dip(128), Dip(3));
        }

        Rectangle Centered(int top, int width, int height)
        {
            return new Rectangle((ClientSize.Width - width) / 2, top, width, height);
        }

        int Dip(int value)
        {
            return (int)Math.Round(value * DeviceDpi / 96.0);
        }

        protected override void OnPaint(PaintEventArgs args)
        {
            base.OnPaint(args);
            if (!iconBounds.IsEmpty) args.Graphics.DrawIcon(mark, iconBounds);
            if (progressBounds.IsEmpty) return;
            using (var track = new SolidBrush(Color.FromArgb(49, 52, 65)))
                args.Graphics.FillRectangle(track, progressBounds);
            var indicator = progressBounds;
            indicator.Width = Dip(30);
            double position = timer.Enabled
                ? (1 - Math.Cos(animation.Elapsed.TotalSeconds * Math.PI / 0.9)) / 2 : 0.5;
            indicator.X += (int)((progressBounds.Width - indicator.Width) * position);
            using (var accent = new SolidBrush(DesktopTheme.Accent))
                args.Graphics.FillRectangle(accent, indicator);
        }

        protected override void Dispose(bool disposing)
        {
            if (disposing)
            {
                timer.Dispose();
                mark.Dispose();
                brandFont.Dispose();
                statusFont.Dispose();
                detailFont.Dispose();
                buttonFont.Dispose();
            }
            base.Dispose(disposing);
        }
    }
}
