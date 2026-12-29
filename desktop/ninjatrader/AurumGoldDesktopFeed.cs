// Aurum Gold Desk: read-only local chart exporter.
// Add to a fixed-expiry GC or MGC 1-minute Last chart with DoNotMerge.
// No orders, account access, network requests or credentials.
using System;
using System.Collections.Generic;
using System.Globalization;
using System.IO;
using System.Linq;
using System.Text;
using System.Text.RegularExpressions;
using System.Threading;
using NinjaTrader.Cbi;
using NinjaTrader.Data;
using NinjaTrader.NinjaScript;

namespace NinjaTrader.NinjaScript.Indicators
{
    public class AurumGoldDesktopFeed : Indicator
    {
        private readonly object sync = new object();
        private readonly SortedDictionary<long, string> bars = new SortedDictionary<long, string>();
        private Timer timer;
        private FileStream writerLock;
        private string symbol, filePath, barPath;
        private readonly string publisherId = Guid.NewGuid().ToString("N");
        private long barRevision, publishedRevision = -1;
        private TimeZoneInfo zone;
        private bool allowed, running;
        private int writing;
        private double? bid, ask, last;
        private long bidAt, askAt, lastAt;
        private static string N(double n) { return n.ToString("R", CultureInfo.InvariantCulture); }
        private static string Q(double? n) { return n.HasValue ? N(n.Value) : "null"; }
        private static bool Positive(double x) { return !Double.IsNaN(x) && !Double.IsInfinity(x) && x > 0; }
        private static string I(long n) { return n.ToString(CultureInfo.InvariantCulture); }
        private static long Now() { return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds(); }

        protected override void OnStateChange()
        {
            if (State == State.SetDefaults)
            {
                Name = "AurumGoldDesktopFeed";
                Description = "Read-only local GC/MGC completed candles and received market-data updates for Aurum.";
                Calculate = Calculate.OnBarClose;
                IsOverlay = true;
                IsSuspendedWhileInactive = false;
            }
            else if (State == State.DataLoaded)
            {
                symbol = Instrument == null ? "" : Instrument.FullName.ToUpperInvariant();
                allowed = Regex.IsMatch(symbol, @"^(GC|MGC) (0[1-9]|1[0-2])-\d{2}$")
                    && BarsPeriod.BarsPeriodType == BarsPeriodType.Minute && BarsPeriod.Value == 1
                    && BarsPeriod.MarketDataType == MarketDataType.Last
                    && Instrument.MasterInstrument.MergePolicy == MergePolicy.DoNotMerge;
                zone = NinjaTrader.Core.Globals.GeneralOptions.TimeZoneInfo;
                if (!allowed)
                    Print("Aurum: use a fixed-expiry GC/MGC 1-minute Last chart and explicit DoNotMerge instrument policy.");
            }
            else if (State == State.Realtime && allowed)
            {
                try
                {
                    string folder = Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData), "AurumGoldDesk", "ninjatrader");
                    Directory.CreateDirectory(folder);
                    filePath = Path.Combine(folder, symbol.Replace(' ', '-') + ".json");
                    barPath = Path.Combine(folder, symbol.Replace(' ', '-') + ".bars.json");
                    // Only one publisher per contract, even across NinjaTrader chart instances.
                    writerLock = new FileStream(filePath + ".lock", FileMode.OpenOrCreate, FileAccess.ReadWrite, FileShare.None);
                    lock (sync) { running = true; }
                    timer = new Timer(Publish, null, 0, 1000);
                    Print("Aurum: read-only publisher active for " + symbol);
                }
                catch (Exception ex)
                {
                    if (writerLock != null) { writerLock.Dispose(); writerLock = null; }
                    Print("Aurum publisher could not start: " + ex.GetType().Name);
                }
            }
            else if (State == State.Terminated)
            {
                lock (sync) { running = false; }
                if (timer != null) timer.Dispose();
                // Wait for any in-flight atomic rewrite before releasing the single-writer lock.
                lock (sync)
                {
                    if (writerLock != null) { writerLock.Dispose(); writerLock = null; }
                }
            }
        }

        protected override void OnBarUpdate()
        {
            if (!allowed || zone == null || CurrentBar < 0 || BarsInProgress != 0) return;
            try
            {
                // NinjaTrader minute bars are stamped with the closing time in the configured app timezone.
                DateTime wall = DateTime.SpecifyKind(Time[0], DateTimeKind.Unspecified);
                if (zone.IsInvalidTime(wall) || zone.IsAmbiguousTime(wall)) return;
                long end = new DateTimeOffset(TimeZoneInfo.ConvertTimeToUtc(wall, zone)).ToUnixTimeMilliseconds();
                if (end <= 60000 || end % 60000 != 0 || end > Now()) return;
                double o = Open[0], h = High[0], l = Low[0], c = Close[0];
                long v = (long)Volume[0];
                if (!Positive(o) || !Positive(h) || !Positive(l) || !Positive(c) || l > Math.Min(o,c) || h < Math.Max(o,c) || v < 0) return;
                string row = "{\"time\":" + (end-60000).ToString(CultureInfo.InvariantCulture)
                    + ",\"open\":" + N(o) + ",\"high\":" + N(h) + ",\"low\":" + N(l)
                    + ",\"close\":" + N(c) + ",\"volume\":" + v.ToString(CultureInfo.InvariantCulture) + "}";
                lock (sync)
                {
                    string previous;
                    if (bars.TryGetValue(end, out previous) && previous == row) return;
                    bars[end] = row;
                    barRevision++;
                    while (bars.Count > 3600) bars.Remove(bars.Keys.First());
                }
            }
            catch (Exception) { /* An invalid timestamp or bar is never substituted. */ }
        }

        protected override void OnMarketData(MarketDataEventArgs update)
        {
            if (!allowed || State != State.Realtime || update.Instrument == null || !String.Equals(update.Instrument.FullName, symbol, StringComparison.OrdinalIgnoreCase) || !Positive(update.Price)) return;
            long time = Now(); // local receipt time, not exchange timestamp or entitlement proof
            lock (sync)
            {
                if (!running) return;
                if (update.MarketDataType == MarketDataType.Bid) { bid = update.Price; bidAt = time; }
                else if (update.MarketDataType == MarketDataType.Ask) { ask = update.Price; askAt = time; }
                else if (update.MarketDataType == MarketDataType.Last) { last = update.Price; lastAt = time; }
            }
        }

        private void WriteAtomic(string destination, string json)
        {
            string temp = destination + "." + Guid.NewGuid().ToString("N") + ".tmp";
            try
            {
                File.WriteAllText(temp, json, new UTF8Encoding(false));
                lock (sync)
                {
                    if (!running) return;
                    if (File.Exists(destination)) File.Replace(temp, destination, null);
                    else File.Move(temp, destination);
                }
            }
            finally
            {
                try { if (File.Exists(temp)) File.Delete(temp); } catch { }
            }
        }

        private void Publish(object ignored)
        {
            if (Interlocked.Exchange(ref writing, 1) != 0) return;
            try
            {
                string quoteJson, barJson = null;
                long revision;
                lock (sync)
                {
                    if (!running || bars.Count == 0) return;
                    revision = barRevision;
                    string header = "{\"version\":1,\"instrument\":\"" + symbol + "\",\"interval\":\"1min\",\"publisherId\":\"" + publisherId + "\",\"barRevision\":" + I(revision);
                    if (revision != publishedRevision)
                        barJson = header + ",\"bars\":[" + String.Join(",", bars.Values) + "]}";
                    quoteJson = header + ",\"generatedAt\":" + I(Now())
                        + ",\"last\":" + Q(last) + ",\"lastReceivedAt\":" + I(lastAt) + ",\"bid\":" + Q(bid)
                        + ",\"bidReceivedAt\":" + I(bidAt) + ",\"ask\":" + Q(ask) + ",\"askReceivedAt\":" + I(askAt) + "}";
                }
                // The larger history changes only with a newly closed bar.
                // The small quote/heartbeat file is written each second.
                if (barJson != null) { WriteAtomic(barPath, barJson); publishedRevision = revision; }
                WriteAtomic(filePath, quoteJson);
            }
            catch (Exception) { /* Relay detects an old heartbeat and refuses to mark it fresh. */ }
            finally { Interlocked.Exchange(ref writing, 0); }
        }
    }
}
