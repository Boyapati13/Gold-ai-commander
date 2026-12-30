using System;
using System.Globalization;
using System.Net.Http;
using System.Net.Http.Headers;
using System.Text;
using System.Threading;
using System.Threading.Tasks;
using NinjaTrader.Data;
using NinjaTrader.NinjaScript;

namespace NinjaTrader.NinjaScript.Strategies
{
    public class GoldCommanderBridge : Strategy
    {
        private int busy;
        private static readonly HttpClient Client = new HttpClient { Timeout = TimeSpan.FromSeconds(5) };
        protected override void OnStateChange()
        {
            if (State == State.SetDefaults)
            {
                Name = "GoldCommanderBridge";
                Description = "Research-only Gold AI Commander bridge; no orders.";
                Calculate = Calculate.OnBarClose;
                BarsRequiredToTrade = 200;
                MaximumBarsLookBack = MaximumBarsLookBack.Infinite;
            }
        }
        protected override void OnBarUpdate()
        {
            if (State != State.Realtime || BarsInProgress != 0 || CurrentBar < 199 ||
                Account == null || Account.Name != "Sim101" ||
                BarsPeriod.BarsPeriodType != BarsPeriodType.Minute ||
                (BarsPeriod.Value != 5 && BarsPeriod.Value != 15 && BarsPeriod.Value != 60)) return;
            string symbol = Instrument.MasterInstrument.Name;
            if (symbol != "GC" && symbol != "MGC") return;
            string token = Environment.GetEnvironmentVariable("GOLD_DESKTOP_TOKEN");
            if (String.IsNullOrEmpty(token) || token.Length < 32) return;
            if (Interlocked.Exchange(ref busy, 1) != 0) return;
            try
            {
                var json = new StringBuilder();
                json.Append("{\"instrument\":\"").Append(Instrument.FullName).Append("\",\"minutes\":").Append(BarsPeriod.Value).Append(",\"candles\":[");
                for (int i = 199; i >= 0; i--)
                {
                    if (i != 199) json.Append(",");
                    json.AppendFormat(CultureInfo.InvariantCulture, "{{\"open\":{0},\"high\":{1},\"low\":{2},\"close\":{3},\"volume\":{4}}}", Open[i], High[i], Low[i], Close[i], Volume[i]);
                }
                json.Append("]}");
                string payload = json.ToString();
                Task.Run(async () =>
                {
                    try
                    {
                        using (var request = new HttpRequestMessage(HttpMethod.Post, "http://127.0.0.1:3011/research"))
                        {
                            request.Headers.Authorization = new AuthenticationHeaderValue("Bearer", token);
                            request.Content = new StringContent(payload, Encoding.UTF8, "application/json");
                            using (var response = await Client.SendAsync(request))
                            {
                                string result = await response.Content.ReadAsStringAsync();
                                Print("Gold Commander: " + result);
                            }
                        }
                    }
                    catch (Exception ex) { Print("Gold Commander bridge unavailable: " + ex.GetType().Name); }
                    finally { Interlocked.Exchange(ref busy, 0); }
                });
            }
            catch { Interlocked.Exchange(ref busy, 0); throw; }
        }
    }
}
