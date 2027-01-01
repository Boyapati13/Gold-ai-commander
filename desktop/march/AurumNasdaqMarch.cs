using System;
using System.IO;
using System.Globalization;
using System.Linq;
using System.Text;
using NinjaTrader.Cbi;
using NinjaTrader.Data;
using NinjaTrader.NinjaScript;
namespace NinjaTrader.NinjaScript.Strategies
{
    public class AurumNasdaqMarch : Strategy
    {
        private string folder,nonce,side,route="GB";
        private int series; private long lastTime; private double lastPrice;
        private long goldBid,goldAsk,nqBid,nqAsk;
        private const string Gold="MGC 02-27", Nasdaq="MNQ 03-27";
        private MarketPosition Holding(){
            lock(Account.Positions){
                foreach(var pos in Account.Positions)
                    if((pos.Instrument.FullName==Gold||pos.Instrument.MasterInstrument.Name=="MNQ")&&pos.MarketPosition!=MarketPosition.Flat)return pos.MarketPosition;
            }
            return MarketPosition.Flat;
        }
        private MarketPosition Own(){
            foreach(var pos in Positions)
                if(pos!=null&&pos.Instrument.MasterInstrument.Name=="MNQ")return pos.MarketPosition;
            return MarketPosition.Flat;
        }
        protected override void OnMarketData(MarketDataEventArgs e){
            if(State!=State.Realtime||e.Instrument==null)return;
            bool nq=e.Instrument.FullName==Nasdaq;
            if(e.Instrument.FullName!=Nasdaq)return;
            if(e.MarketDataType==MarketDataType.Last){lastPrice=e.Price;lastTime=NowMs();}
            if(e.MarketDataType==MarketDataType.Ask){if(nq)nqAsk=NowMs();else goldAsk=NowMs();}
            if(e.MarketDataType==MarketDataType.Bid){if(nq)nqBid=NowMs();else goldBid=NowMs();}
        }
        private long started,bar,lastExport,lastPulse;
        private FileStream lease;
        private System.Threading.Timer watchdog;
        private volatile string openFill;
        private bool halted,waiting,exiting;
        private Order pending;
        private BarsRequest march;
        private volatile bool loaded;
        private void UpdateMarch(object sender,BarsUpdateEventArgs e) { }
        private void Subscribe(){
            march=new BarsRequest(Instrument,DateTime.Now.AddDays(-7),DateTime.Now);
            march.BarsPeriod=new BarsPeriod{BarsPeriodType=BarsPeriodType.Minute,Value=5,MarketDataType=MarketDataType.Last};
            march.TradingHours=BarsArray[0].TradingHours;
            march.MergePolicy=MergePolicy.DoNotMerge;
            march.Update+=UpdateMarch;
            march.Request((r,err,msg)=>{
                if(err==ErrorCode.NoError&&r==march&&r.MergePolicy==MergePolicy.DoNotMerge)loaded=true;
                else Log("March-only bars unavailable: "+err,LogLevel.Warning);
            });
        }
        private static long NowMs(){return DateTimeOffset.UtcNow.ToUnixTimeMilliseconds();}
        private static string Num(double n){return n.ToString("R",CultureInfo.InvariantCulture);}
        private string Local(string name){return Path.Combine(folder,name);}
        private bool Safe(){
            return State==State.Realtime && Account!=null && Account.Name=="Sim101" &&
                Account.Provider==Provider.Simulator && BarsArray[0].Instrument.FullName==Nasdaq;
        }
        protected override void OnStateChange(){
            if(State==State.SetDefaults){
                Name="AurumNasdaqMarch";
                Calculate=Calculate.OnEachTick;
                StartBehavior=StartBehavior.WaitUntilFlat;
                IsExitOnSessionCloseStrategy=true;
                ExitOnSessionCloseSeconds=60;
                ConnectionLossHandling=ConnectionLossHandling.StopStrategy;
                DisconnectDelaySeconds=10;
                RealtimeErrorHandling=RealtimeErrorHandling.StopCancelClose;
                EntriesPerDirection=1;
            }else if(State==State.Configure){

            }else if(State==State.Realtime){
                Log("Aurum checks Sim101="+(Account.Name=="Sim101")+" provider="+Account.Provider+" instrument="+Instrument.FullName+" type="+BarsArray[0].BarsPeriod.BarsPeriodType+" value="+BarsArray[0].BarsPeriod.Value+" data="+BarsArray[0].BarsPeriod.MarketDataType+" tick="+Num(TickSize)+" point="+Instrument.MasterInstrument.PointValue+" merge="+Instrument.MasterInstrument.MergePolicy+" position="+Holding(),LogLevel.Information);
                if(!Safe()||BarsArray[0].BarsPeriod.BarsPeriodType!=BarsPeriodType.Minute||BarsArray[0].BarsPeriod.Value!=1||
                   BarsArray[0].BarsPeriod.MarketDataType!=MarketDataType.Last||TickSize!=0.25||
                   Instrument.MasterInstrument.PointValue!=2||
                   Holding()!=MarketPosition.Flat){
                    Log(Name+" inactive: check Sim101 flat, contract, DoNotMerge and 1 minute Last",LogLevel.Warning);return;
                }
                folder=Path.Combine(Environment.GetFolderPath(Environment.SpecialFolder.LocalApplicationData),"AurumGoldDesk","ninjatrader");
                Directory.CreateDirectory(folder);
                lease=new FileStream(Local("sim101.mnq.lock"),FileMode.OpenOrCreate,FileAccess.ReadWrite,FileShare.None);

                nonce=Guid.NewGuid().ToString("N");started=NowMs();Subscribe();
                watchdog=new System.Threading.Timer(_=>{
                    if(State==State.Realtime)TriggerCustomEvent(o=>Poll(false),null);
                },null,1000,1000);
                Print("Aurum Sim101 monitoring. Check /sim101 for readiness.");
            }else if(State==State.Terminated){
                loaded=false;if(march!=null){march.Update-=UpdateMarch;march.Dispose();march=null;}
                if(watchdog!=null)watchdog.Dispose();
                if(lease!=null){lease.Dispose();lease=null;}
            }
        }
        private void Publish(string name,string content){
            string dest=Local(name),temp=dest+"."+nonce;
            File.WriteAllText(temp,content,new UTF8Encoding(false));
            for(int retry=0;;retry++){
                try{if(File.Exists(dest))File.Replace(temp,dest,null);else File.Move(temp,dest);break;}
                catch(IOException ex){
                    int code=ex.HResult & 65535;
                    if(retry>=3||(code!=32&&code!=33))throw;
                    System.Threading.Thread.Sleep(5);
                }
            }
        }
        private void History(){
            if(!loaded||march==null)return;
            var a=march.Bars;
            int end=a.Count-1,begin=Math.Max(0,end-240);
            var b=new StringBuilder("{\"id\":\""+nonce+"\",\"rows\":[[");
            for(int j=begin;j<end;j++){
                DateTime wall=DateTime.SpecifyKind(a.GetTime(j),DateTimeKind.Unspecified);
                long t=new DateTimeOffset(TimeZoneInfo.ConvertTimeToUtc(wall,NinjaTrader.Core.Globals.GeneralOptions.TimeZoneInfo)).ToUnixTimeMilliseconds();
                if(j>begin)b.Append(",");
                b.Append("["+t+","+Num(a.GetOpen(j))+","+Num(a.GetHigh(j))+","+Num(a.GetLow(j))+","+Num(a.GetClose(j))+","+Num(a.GetVolume(j))+"]");
            }
            Publish("sim101.mnq.history",b.Append("]]}").ToString());
        }
        private void Record(string kind,double price,double fee,string id){
            using(var f=new FileStream(Local("sim101.log"),FileMode.Append,FileAccess.Write,FileShare.Read)){
                byte[] row=Encoding.UTF8.GetBytes(kind+"|"+NowMs()+"|"+bar+"|"+side+"|"+Num(price)+"|"+Num(fee)+"|"+id+"|"+route+"\n");
                f.Write(row,0,row.Length);f.Flush(true);
            }
        }
        protected override void OnExecutionUpdate(Execution execution,string executionId,double price,int quantity,MarketPosition marketPosition,string orderId,DateTime time){
            if(!Safe()||lease==null||execution.Order==null)return;
            bool entry=execution.Order.Name=="AurumEntry";
            try{
                openFill=entry?(side=="BUY"?"Long":"Short"):null;
                Record(entry?"ENTRY":"EXIT",price,execution.Commission,executionId);
                waiting=false;pending=null;
                if(quantity!=1)Halt();
                if(halted&&entry)Halt();
            }catch(Exception){Halt();}
        }
        protected override void OnOrderUpdate(Order order,double limitPrice,double stopPrice,int quantity,int filled,
            double averageFillPrice,OrderState orderState,DateTime time,ErrorCode error,string comment){
            if(!Safe()||lease==null)return;
            if(order.Name=="AurumEntry"){
                pending=order;
                if(orderState==OrderState.Cancelled||orderState==OrderState.Rejected){pending=null;halted=true;}
            }
            if(error!=ErrorCode.NoError)halted=true;
        }
        private void Halt(){
            if(!Safe()||lease==null)return;
            if(!halted)Log("Aurum halted. Check Sim101 orders and positions before restarting.",LogLevel.Warning);
            halted=true;
            if(pending!=null&&(pending.OrderState==OrderState.Working||pending.OrderState==OrderState.Accepted))CancelOrder(pending);
            if(!exiting&&Own()!=MarketPosition.Flat){
                exiting=true;
                if(Own()==MarketPosition.Long)ExitLong(series,1,"AurumHalt","AurumEntry");
                else ExitShort(series,1,"AurumHalt","AurumEntry");
            }
        }
        protected override void OnBarUpdate(){
            if(BarsInProgress==0&&State==State.Realtime)Poll(true);
        }
        private long next;
        private static readonly TimeZoneInfo Chicago=TimeZoneInfo.FindSystemTimeZoneById("Central Standard Time");
        private bool InCutoff(bool flatten){
            DateTime t=TimeZoneInfo.ConvertTimeFromUtc(DateTime.UtcNow,Chicago);
            int m=t.Hour*60+t.Minute;
            return t.DayOfWeek==DayOfWeek.Saturday || (t.DayOfWeek==DayOfWeek.Sunday&&m<1020)
                || (m>=(flatten?959:934)&&(m<1020||t.DayOfWeek==DayOfWeek.Friday));
        }
        private string ReadCommand(){
            for(int i=0;;i++){
                try{
                    using(var stream=new FileStream(Local("sim101.mnq.command"),FileMode.Open,FileAccess.Read,FileShare.ReadWrite|FileShare.Delete))
                    using(var reader=new StreamReader(stream,Encoding.UTF8))return reader.ReadToEnd();
                }catch(IOException ex){
                    int code=ex.HResult & 65535;
                    if(i>=5||(code!=32&&code!=33&&code!=2))throw;
                    System.Threading.Thread.Sleep(5);
                }
            }
        }
        private void Poll(bool tick){
            if(lease==null||!Safe())return;
            long now=NowMs();
            try{
                if(now>=lastPulse+1000){
                    Publish("sim101.mnq.pulse",nonce+"|"+now+"|"+(halted?"HALTED":(openFill??Holding().ToString())));
                    lastPulse=now;
                    Publish("sim101.mnq.quote",nonce+"|"+Instrument.FullName+"|"+Num(GetCurrentBid(0))+"|"+nqBid+"|"+Num(GetCurrentAsk(0))+"|"+nqAsk+"|"+Num(lastPrice)+"|"+lastTime+"|"+(CurrentBars[0]>0?new DateTimeOffset(TimeZoneInfo.ConvertTimeToUtc(DateTime.SpecifyKind(Times[0][1],DateTimeKind.Unspecified),NinjaTrader.Core.Globals.GeneralOptions.TimeZoneInfo)).ToUnixTimeMilliseconds():0));
                }
                if(halted||File.Exists(Local("STOP"))){Halt();return;}
                if(InCutoff(true)&&(waiting||Own()!=MarketPosition.Flat)){Halt();return;}
                if(now-lastExport>=5000){History();lastExport=now;}
                if(tick&&now<next)return;
                if(tick)next=now+250;
                if(!File.Exists(Local("sim101.mnq.command"))){if(now-started>15000)Halt();return;}
                string[] p=ReadCommand().Trim().Split('|');
                long stamp;
                now=NowMs();
                if(p.Length<4||!long.TryParse(p[1],out stamp)||stamp>now||now-stamp>10000){
                    if(now-started>15000)Halt();return;
                }
                if((p[3]=="FAULT"||p[3]=="FLAT") && (waiting||Own()!=MarketPosition.Flat)){Halt();return;}
                if(!tick||openFill!=null||waiting||InCutoff(false)||p.Length!=9||p[0]!=nonce||now-stamp>3500||
                   Holding()!=MarketPosition.Flat||Own()!=MarketPosition.Flat)return;
                bool nq=p[8]=="NP";
                if(!nq)return;
                int index=0;
                if(BarsInProgress!=index||now-(nq?nqAsk:goldAsk)>5000||now-(nq?nqBid:goldBid)>5000)return;
                long key;int sl,tp,lines;double quote;
                if(!long.TryParse(p[4],out key)||key<=started||key<=bar||key>stamp||now-key>30000||
                   !int.TryParse(p[2],out lines)||!int.TryParse(p[5],out sl)||!int.TryParse(p[6],out tp)||
                   sl<1||sl>(nq?300:150)||tp<2*sl||tp>(nq?800:400)||(p[3]!="BUY"&&p[3]!="SELL")||
                   !double.TryParse(p[7],NumberStyles.Float,CultureInfo.InvariantCulture,out quote)||!(quote>0))return;
                double ask=GetCurrentAsk(index),bid=GetCurrentBid(index);
                if(!(bid>0&&ask>=bid&&ask-bid<=(nq?0.750001:0.300001))||Math.Abs((p[3]=="BUY"?ask:bid)-quote)>(nq?0.250001:0.100001))return;
                lock(string.Intern("Aurum.Sim101.Shared.Entry")){
                string[] log=File.Exists(Local("sim101.log"))?File.ReadAllLines(Local("sim101.log")):new string[0];
                if(log.Length!=lines||log.Any(r=>r.StartsWith("REQUEST|")&&r.Split('|')[2]==p[4]))return;
                lock(Account.Orders){
                    if(Account.Orders.Any(o=>(o.Instrument.FullName==Gold||o.Instrument.MasterInstrument.Name=="MNQ")&&
                        o.OrderState!=OrderState.Filled&&o.OrderState!=OrderState.Cancelled&&o.OrderState!=OrderState.Rejected))return;
                }
                if(File.Exists(Local("STOP"))||InCutoff(false)||!Safe())return;
                series=index;route=p[8];bar=key;side=p[3];waiting=true;
                Record("REQUEST",0,0,Guid.NewGuid().ToString("N"));}
                SetStopLoss(CalculationMode.Ticks,sl);SetProfitTarget(CalculationMode.Ticks,tp);
                if(side=="BUY")EnterLong(index,1,"AurumEntry");else EnterShort(index,1,"AurumEntry");
            }catch(Exception e){Log("Aurum fail closed: "+e.Message,LogLevel.Warning);Halt();}
        }
    }
}
