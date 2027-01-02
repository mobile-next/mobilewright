package dev.mobilewright.races;
import android.animation.*; import android.app.Activity; import android.os.*; import android.view.*; import android.widget.*;
/**
 * Screens that change a set delay after a tap on "Go". String extras: scene, delay (ms).
 * A tap that lands on the wrong control shows up in "hits T/D": target / decoy.
 */
public class RaceActivity extends Activity {
  final Handler h=new Handler(Looper.getMainLooper()); int t=0,d=0; TextView hits;
  void hit(boolean target){ if(target)t++; else d++; hits.setText("hits "+t+"/"+d); }
  @Override public void onCreate(Bundle b){ super.onCreate(b);
    String scene=getIntent().getStringExtra("scene"); int delay=Integer.parseInt(getIntent().getStringExtra("delay"));
    LinearLayout l=Ui.col(this); hits=Ui.text(this,"hits 0/0"); l.addView(hits);
    LinearLayout box=new LinearLayout(this); box.setOrientation(LinearLayout.VERTICAL);
    Button go=Ui.btn(this,"Go",()->start(scene,delay,box)); l.addView(go); l.addView(box); setContentView(l); }
  void start(String scene,int delay,LinearLayout box){ box.removeAllViews();
    Button target=Ui.btn(this,"Target",()->hit(true));
    switch(scene){
      // content loads above the target and pushes it down; a decoy takes its place
      case "shift": box.addView(target); h.postDelayed(()->box.addView(Ui.btn(this,"Decoy",()->hit(false)),0),delay); break;
      // the target slides in for `delay` ms, over a decoy that fills the path
      case "slide": { FrameLayout f=new FrameLayout(this); View dec=Ui.btn(this,"Decoy",()->hit(false)); f.addView(dec,new FrameLayout.LayoutParams(-1,1200));
        f.addView(target,new FrameLayout.LayoutParams(-1,150)); box.addView(f); long t0=SystemClock.uptimeMillis();
        target.setTranslationY(1000); h.post(new Runnable(){ public void run(){ float p=Math.min(1f,(SystemClock.uptimeMillis()-t0)/(float)Math.max(1,delay)); target.setTranslationY(1000*(1-p)); if(p<1)h.postDelayed(this,16);} }); break; }
      // the next page has a button of the same name; the old one still shows for `delay` ms
      case "samename": { Button old=Ui.btn(this,"Target",()->hit(false)); box.addView(old); h.postDelayed(()->{ box.removeAllViews(); box.addView(target); },delay); break; }
      // enabled only after `delay`
      case "enable": target.setEnabled(false); box.addView(target); h.postDelayed(()->target.setEnabled(true),delay); break;
      // rows arrive late, for count() and isVisible(), which read once
      case "rows": h.postDelayed(()->{ for(int i=1;i<=3;i++) box.addView(Ui.text(this,"Row "+i)); },delay); break;
    } }
}
