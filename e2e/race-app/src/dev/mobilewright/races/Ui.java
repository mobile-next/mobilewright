package dev.mobilewright.races;
import android.app.Activity; import android.view.*; import android.widget.*;
class Ui {
  static LinearLayout col(Activity a){ LinearLayout l=new LinearLayout(a); l.setOrientation(LinearLayout.VERTICAL); l.setPadding(40,160,40,40); return l; }
  static <T extends TextView> T name(T v,String desc,String text){ v.setTag(desc); v.setText(text); v.setTextSize(18); v.setAllCaps(false); return v; }
  static Button btn(Activity a,String text,Runnable r){ Button b=name(new Button(a),text,text); b.setOnClickListener(x->r.run()); return b; }
  static TextView text(Activity a,String t){ return name(new TextView(a),t,t); }
}
