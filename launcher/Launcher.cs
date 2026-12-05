using System;
using System.Diagnostics;
using System.IO;
using System.Text;

internal static class LuchLauncher
{
    [STAThread]
    private static int Main(string[] args)
    {
        string baseDir = AppDomain.CurrentDomain.BaseDirectory;
        string appPath = Path.Combine(baseDir, "LUCH-app.exe");
        string logPath = Path.Combine(Path.GetTempPath(), "LUCH-launcher.log");

        try
        {
            if (!File.Exists(appPath))
            {
                SafeLog(logPath, "Не найден LUCH-app.exe рядом с лаунчером: " + appPath);
                return 2;
            }

            var info = new ProcessStartInfo(appPath);
            info.UseShellExecute = false;
            info.WorkingDirectory = baseDir;

            var arguments = new StringBuilder("--no-sandbox");
            foreach (string arg in args)
            {
                arguments.Append(' ');
                arguments.Append(QuoteArgument(arg));
            }
            info.Arguments = arguments.ToString();

            using (Process process = Process.Start(info))
            {
                if (process == null)
                {
                    SafeLog(logPath, "Process.Start вернул null для " + appPath);
                    return 3;
                }
                process.WaitForExit();
                return process.ExitCode;
            }
        }
        catch (Exception error)
        {
            SafeLog(logPath, DateTime.Now.ToString("u") + " " + error);
            return 1;
        }
    }

    private static string QuoteArgument(string value)
    {
        if (string.IsNullOrEmpty(value)) return "\"\"";
        return "\"" + value.Replace("\"", "\\\"") + "\"";
    }

    private static void SafeLog(string path, string message)
    {
        try
        {
            File.AppendAllText(path, message + Environment.NewLine, Encoding.UTF8);
        }
        catch
        {
            // Лог — не критичная часть запуска.
        }
    }
}
