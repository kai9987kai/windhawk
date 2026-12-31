using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.IO;
using System.IO.Compression;
using System.Linq;
using System.Reflection;
using System.Runtime.InteropServices;
using System.Windows.Forms;

// Enable Framework 4.6.2 long-path handling even when compiled with the
// in-box csc.exe. VSCodium's nested files also need it during rollback.
[assembly: System.Runtime.Versioning.TargetFramework(".NETFramework,Version=v4.6.2")]

internal static class Program
{
    private const string PayloadResourceName = "WindhawkPortablePayload.zip";
    private const string AppName = "Windhawk Custom Portable";
    private const string ShortcutName = "Windhawk Custom Portable";

    [STAThread]
    private static int Main(string[] args)
    {
        bool silent = args.Any(arg => string.Equals(arg, "/silent", StringComparison.OrdinalIgnoreCase));
        bool shortcuts = !args.Any(arg => string.Equals(arg, "/noshortcuts", StringComparison.OrdinalIgnoreCase));
        try
        {
            string targetDir = GetTargetDir(args) ?? Path.Combine(
                Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),
                "Programs",
                "Windhawk-Custom-Portable");
            VerifyTarget(targetDir);
            if (!silent)
            {
                var result = MessageBox.Show(
                    "Install " + AppName + " to:\n\n" + targetDir,
                    AppName + " Installer",
                    MessageBoxButtons.OKCancel,
                    MessageBoxIcon.Information);

                if (result != DialogResult.OK)
                {
                    return 1;
                }
            }

            InstallPayload(targetDir);
            if (shortcuts)
            {
                CreateShellShortcuts(targetDir);
            }

            if (!silent)
            {
                var launchResult = MessageBox.Show(
                    AppName + " was installed successfully.\n\nLaunch it now?",
                    AppName + " Installer",
                    MessageBoxButtons.YesNo,
                    MessageBoxIcon.Information);

                if (launchResult == DialogResult.Yes)
                {
                    Process.Start(new ProcessStartInfo
                    {
                        FileName = Path.Combine(targetDir, "windhawk.exe"),
                        WorkingDirectory = targetDir,
                        UseShellExecute = true,
                    });
                }
            }

            return 0;
        }
        catch (Exception ex)
        {
            string message = AppName + " installation failed.\n\n" + ex.Message;

            if (silent)
            {
                Console.Error.WriteLine(message);
            }
            else
            {
                MessageBox.Show(
                    message,
                    AppName + " Installer",
                    MessageBoxButtons.OK,
                    MessageBoxIcon.Error);
            }

            return 2;
        }
    }

    private static string GetTargetDir(string[] args)
    {
        const string Prefix = "/dir=";

        foreach (string arg in args)
        {
            if (!arg.StartsWith(Prefix, StringComparison.OrdinalIgnoreCase))
            {
                continue;
            }

            string configuredPath = arg.Substring(Prefix.Length).Trim().Trim('"');
            if (string.IsNullOrWhiteSpace(configuredPath))
            {
                throw new ArgumentException("The /dir argument must include a target path.");
            }

            string path = Path.GetFullPath(Environment.ExpandEnvironmentVariables(configuredPath));
            if (path.StartsWith(@"\\?\", StringComparison.Ordinal) ||
                path.StartsWith(@"\\.\", StringComparison.Ordinal))
            {
                throw new ArgumentException("Choose an ordinary drive or network folder.");
            }
            return path;
        }

        return null;
    }

    private static readonly string[] ManagedEntries = {
        "Engine", "UI", "Compiler", "windhawk.exe", "windhawk.ini",
        "windhawk-x64-helper.exe", "command-line.txt"
    };

    private static void RejectLink(string path)
    {
        if ((File.GetAttributes(path) & FileAttributes.ReparsePoint) != 0)
        {
            throw new IOException("Linked installation path: " + path);
        }
    }

    private static void VerifyTarget(string path)
    {
        var target = new DirectoryInfo(path);
        if (target.Parent == null || File.Exists(path))
        {
            throw new IOException("Choose a dedicated portable installation folder.");
        }
        for (var dir = target; dir != null; dir = dir.Parent)
        {
            if (dir.Exists) RejectLink(dir.FullName);
        }

        if (!target.Exists) return;
        var entries = target.GetFileSystemInfos();
        if (entries.Length == 0) return;
        foreach (var entry in entries)
        {
            if ((entry.Attributes & FileAttributes.ReparsePoint) != 0)
            {
                throw new IOException("Linked entry at the installation root: " + entry.Name);
            }
        }
        string config = Path.Combine(path, "windhawk.ini");
        if (!File.Exists(Path.Combine(path, "windhawk.exe")) ||
            !File.Exists(config) ||
            !File.ReadLines(config).Any(line => line.Trim().Equals("Portable=1", StringComparison.OrdinalIgnoreCase)))
        {
            throw new IOException("The selected folder is not a portable Windhawk installation.");
        }
    }

    private static void MoveEntry(string source, string destination)
    {
        if (Directory.Exists(source)) Directory.Move(source, destination);
        else File.Move(source, destination);
    }

    // Framework long-path support alone still depends on the machine's
    // Win32 policy. Use extended paths for the validated on-disk operations.
    private static string ExtendedPath(string absolute)
    {
        if (absolute.StartsWith(@"\\", StringComparison.Ordinal))
        {
            return @"\\?\UNC\" + absolute.Substring(2);
        }
        return @"\\?\" + absolute;
    }

    private static void InstallPayload(string targetDir)
    {
        // Staging is on the destination volume so that rollover uses renames.
        string parent = ExtendedPath(new DirectoryInfo(targetDir).Parent.FullName);
        string temp = Path.Combine(parent, ".windhawk-install-" + Guid.NewGuid().ToString("N"));
        string incoming = Path.Combine(temp, "new");
        string backup = Path.Combine(temp, "old");
        Directory.CreateDirectory(incoming);
        Directory.CreateDirectory(backup);
        bool keepBackup = false;
        try
        {
            using (Stream payload = Assembly.GetExecutingAssembly().GetManifestResourceStream(PayloadResourceName))
            {
                if (payload == null) throw new InvalidDataException("Embedded payload not found.");
                using (var archive = new ZipArchive(payload, ZipArchiveMode.Read))
                {
                    foreach (var entry in archive.Entries)
                    {
                        string[] parts = entry.FullName.Replace('\\', '/').TrimEnd('/').Split('/');
                        if (parts.Any(part => String.IsNullOrWhiteSpace(part) ||
                            part.EndsWith(".") || part.EndsWith(" ") ||
                            part.IndexOfAny(Path.GetInvalidFileNameChars()) != -1))
                        {
                            throw new InvalidDataException("Invalid archive path.");
                        }
                        if (!ManagedEntries.Contains(parts[0], StringComparer.OrdinalIgnoreCase) &&
                            !parts[0].Equals("Data", StringComparison.OrdinalIgnoreCase))
                        {
                            throw new InvalidDataException("Unexpected portable payload entry: " + parts[0]);
                        }

                        // Extended paths preserve separators verbatim. Join the
                        // validated components using Windows separators only.
                        string output = Path.Combine(incoming, Path.Combine(parts));
                        if (entry.Name.Length == 0)
                        {
                            if (entry.Length != 0) throw new InvalidDataException("Invalid directory entry.");
                            Directory.CreateDirectory(output);
                        }
                        else
                        {
                            Directory.CreateDirectory(Path.GetDirectoryName(output));
                            entry.ExtractToFile(output, false);
                        }
                    }
                }
            }
            if (!File.Exists(Path.Combine(incoming, "windhawk.exe")) ||
                !File.Exists(Path.Combine(incoming, "windhawk.ini")) ||
                !Directory.Exists(Path.Combine(incoming, "Engine")) ||
                !Directory.Exists(Path.Combine(incoming, "UI")) ||
                !Directory.Exists(Path.Combine(incoming, "Compiler")))
            {
                throw new InvalidDataException("Incomplete portable payload.");
            }

            VerifyTarget(targetDir);
            targetDir = ExtendedPath(targetDir);
            Directory.CreateDirectory(targetDir);
            var saved = new Stack<string>();
            var installed = new Stack<string>();
            try
            {
                foreach (string name in ManagedEntries)
                {
                    string dest = Path.Combine(targetDir, name);
                    string source = Path.Combine(incoming, name);
                    if (File.Exists(dest) || Directory.Exists(dest))
                    {
                        MoveEntry(dest, Path.Combine(backup, name));
                        saved.Push(name);
                    }
                    if (File.Exists(source) || Directory.Exists(source))
                    {
                        MoveEntry(source, dest);
                        installed.Push(name);
                    }
                }
                // Never ship or mirror user profiles, settings or installed mods.
                Directory.CreateDirectory(Path.Combine(targetDir, "Data", "Engine"));
            }
            catch
            {
                keepBackup = true;
                foreach (string name in installed)
                {
                    MoveEntry(Path.Combine(targetDir, name), Path.Combine(incoming, name));
                }
                foreach (string name in saved)
                {
                    MoveEntry(Path.Combine(backup, name), Path.Combine(targetDir, name));
                }
                keepBackup = false;
                throw;
            }
        }
        finally
        {
            if (!keepBackup)
            {
                Directory.Delete(temp, true);
            }
            else
            {
                Console.Error.WriteLine("Previous files retained at " + backup);
            }
        }
    }

    private static void CreateShellShortcuts(string targetDir)
    {
        string exePath = Path.Combine(targetDir, "windhawk.exe");
        string desktopShortcutPath = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.DesktopDirectory),
            ShortcutName + ".lnk");
        string startMenuShortcutPath = Path.Combine(
            Environment.GetFolderPath(Environment.SpecialFolder.Programs),
            ShortcutName + ".lnk");

        CreateShortcut(desktopShortcutPath, exePath, targetDir);
        CreateShortcut(startMenuShortcutPath, exePath, targetDir);

        // Windows doesn't reliably expose taskbar pinning to third-party
        // installers, so only use it when the shell advertises a taskbar verb.
        TryPinToTaskbar(startMenuShortcutPath);
    }

    private static void CreateShortcut(string shortcutPath,
                                       string targetPath,
                                       string workingDirectory)
    {
        string shortcutDirectory = Path.GetDirectoryName(shortcutPath);
        if (!string.IsNullOrEmpty(shortcutDirectory))
        {
            Directory.CreateDirectory(shortcutDirectory);
        }

        Type shellType = Type.GetTypeFromProgID("WScript.Shell");
        if (shellType == null)
        {
            throw new InvalidOperationException("WScript.Shell is not available.");
        }

        object shellObject = Activator.CreateInstance(shellType);

        try
        {
            object shortcutObject = shellType.InvokeMember(
                "CreateShortcut",
                BindingFlags.InvokeMethod,
                null,
                shellObject,
                new object[] { shortcutPath });

            Type shortcutType = shortcutObject.GetType();
            shortcutType.InvokeMember("TargetPath",
                                      BindingFlags.SetProperty,
                                      null,
                                      shortcutObject,
                                      new object[] { targetPath });
            shortcutType.InvokeMember("WorkingDirectory",
                                      BindingFlags.SetProperty,
                                      null,
                                      shortcutObject,
                                      new object[] { workingDirectory });
            shortcutType.InvokeMember("IconLocation",
                                      BindingFlags.SetProperty,
                                      null,
                                      shortcutObject,
                                      new object[] { targetPath + ",0" });
            shortcutType.InvokeMember("Save",
                                      BindingFlags.InvokeMethod,
                                      null,
                                      shortcutObject,
                                      Array.Empty<object>());

            Marshal.FinalReleaseComObject(shortcutObject);
        }
        finally
        {
            Marshal.FinalReleaseComObject(shellObject);
        }
    }

    private static void TryPinToTaskbar(string shortcutPath)
    {
        try
        {
            Type shellType = Type.GetTypeFromProgID("Shell.Application");
            if (shellType == null)
            {
                return;
            }

            object shellObject = Activator.CreateInstance(shellType);

            try
            {
                string folderPath = Path.GetDirectoryName(shortcutPath);
                string shortcutName = Path.GetFileName(shortcutPath);
                if (string.IsNullOrEmpty(folderPath) || string.IsNullOrEmpty(shortcutName))
                {
                    return;
                }

                object folder = shellType.InvokeMember(
                    "NameSpace",
                    BindingFlags.InvokeMethod,
                    null,
                    shellObject,
                    new object[] { folderPath });
                if (folder == null)
                {
                    return;
                }

                try
                {
                    Type folderType = folder.GetType();
                    object item = folderType.InvokeMember(
                        "ParseName",
                        BindingFlags.InvokeMethod,
                        null,
                        folder,
                        new object[] { shortcutName });
                    if (item == null)
                    {
                        return;
                    }

                    try
                    {
                        Type itemType = item.GetType();
                        object verbs = itemType.InvokeMember(
                            "Verbs",
                            BindingFlags.InvokeMethod,
                            null,
                            item,
                            Array.Empty<object>());
                        if (verbs == null)
                        {
                            return;
                        }

                        try
                        {
                            Type verbsType = verbs.GetType();
                            int count = (int)verbsType.InvokeMember(
                                "Count",
                                BindingFlags.GetProperty,
                                null,
                                verbs,
                                null);

                            for (int i = 0; i < count; i++)
                            {
                                object verb = verbsType.InvokeMember(
                                    "Item",
                                    BindingFlags.InvokeMethod,
                                    null,
                                    verbs,
                                    new object[] { i });
                                if (verb == null)
                                {
                                    continue;
                                }

                                try
                                {
                                    string name = (string)verb.GetType().InvokeMember(
                                        "Name",
                                        BindingFlags.GetProperty,
                                        null,
                                        verb,
                                        null);
                                    string normalizedName =
                                        (name ?? string.Empty).Replace("&", string.Empty)
                                                              .Trim()
                                                              .ToLowerInvariant();

                                    if (normalizedName.Contains("taskbar"))
                                    {
                                        verb.GetType().InvokeMember(
                                            "DoIt",
                                            BindingFlags.InvokeMethod,
                                            null,
                                            verb,
                                            Array.Empty<object>());
                                        return;
                                    }
                                }
                                finally
                                {
                                    Marshal.FinalReleaseComObject(verb);
                                }
                            }
                        }
                        finally
                        {
                            Marshal.FinalReleaseComObject(verbs);
                        }
                    }
                    finally
                    {
                        Marshal.FinalReleaseComObject(item);
                    }
                }
                finally
                {
                    Marshal.FinalReleaseComObject(folder);
                }
            }
            finally
            {
                Marshal.FinalReleaseComObject(shellObject);
            }
        }
        catch
        {
            // Best-effort only. Current Windows builds may block taskbar pinning
            // for third-party installers.
        }
    }
}
