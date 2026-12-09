/* Node-API byte kernels. IEEE double arithmetic, round-to-nearest as in JS;
 * no fast-math or fused multiply-add. No files, processes, network or GPU.
 * Buffers and dimensions are checked before any native access. */
#include <node_api.h>
#include <stdint.h>
#include <stdlib.h>
#include <math.h>
#include <string.h>

static inline double clamp(double x,double a,double b){return x<a?a:x>b?b:x;}
/* floor(x + .5) is NOT JS Math.round: adding .5 can round the double
 * immediately below .5 up to 1. Compare the fractional part instead. */
static inline uint8_t byte(double x){if(x<=0)return 0;if(x>=255)return 255;double whole=floor(x);return (uint8_t)(whole+(x-whole>=.5));}
static inline int border(int x,int n,int mode){
  if(mode==2)return x<0||x>=n?-1:x;
  if(mode==1)return x<0?0:x>=n?n-1:x;
  if(n==1)return 0;int p=2*(n-1);x=((x%p)+p)%p;return x<n?x:p-x;
}
static napi_value fail(napi_env env){napi_throw_error(env,NULL,"Invalid native composition kernel input");return NULL;}
static _Thread_local uint8_t printTable[65536];
static _Thread_local double printAmount=-1,printKind=-1;
static napi_value run(napi_env env,napi_callback_info info){
  napi_value args[3];size_t argc=3;uint32_t op,nb,np;bool arr;
  if(napi_get_cb_info(env,info,&argc,args,NULL,NULL)!=napi_ok||argc!=3||napi_get_value_uint32(env,args[0],&op)!=napi_ok)return fail(env);
  if(napi_is_array(env,args[1],&arr)!=napi_ok||!arr||napi_get_array_length(env,args[1],&nb)!=napi_ok||nb<1||nb>6)return fail(env);
  if(napi_is_array(env,args[2],&arr)!=napi_ok||!arr||napi_get_array_length(env,args[2],&np)!=napi_ok||np>24)return fail(env);
  uint8_t *b[6]={0};size_t len[6]={0};double p[24]={0};napi_value v;
  for(uint32_t i=0;i<nb;i++){bool buffer;if(napi_get_element(env,args[1],i,&v)!=napi_ok||napi_is_buffer(env,v,&buffer)!=napi_ok||!buffer||napi_get_buffer_info(env,v,(void**)&b[i],&len[i])!=napi_ok)return fail(env);}
  for(uint32_t i=0;i<np;i++)if(napi_get_element(env,args[2],i,&v)!=napi_ok||napi_get_value_double(env,v,&p[i])!=napi_ok||!isfinite(p[i]))return fail(env);
  size_t size=len[0];
  if(op==6){if(nb!=1||np!=0||size%4)return fail(env);size=size/4*3;}
  if(op==7){if(nb!=2||np!=0||size%3||len[1]!=size)return fail(env);size=size/3*4;}
  if(op==8){if(nb!=1||np!=0||size%4)return fail(env);size=3;}
  if(op==0){if(np!=12||p[0]<1||p[0]>16384||p[1]<1||p[1]>16384||p[2]<1||p[2]>16384||p[3]<1||p[3]>16384||floor(p[0])!=p[0]||floor(p[1])!=p[1]||floor(p[2])!=p[2]||floor(p[3])!=p[3]||p[11]<0||p[11]>2||floor(p[11])!=p[11])return fail(env);size=(size_t)p[2]*(size_t)p[3]*3;}
  if(size==0||size>256*1024*1024||(op!=7&&size%3))return fail(env);
  if(op==0){if(nb!=1||len[0]!=(size_t)p[0]*(size_t)p[1]*3||p[4]<=0)return fail(env);}
  else if(op==1){if(nb!=2||np!=1||len[1]!=768)return fail(env);}
  else if(op==2){if(nb!=4||np!=3||len[1]!=size/3||len[2]!=size/3||len[3]!=size/3)return fail(env);}
  else if(op==3){if(nb!=1||np!=5||p[0]<1||p[1]<1||p[0]>16384||p[1]>16384||floor(p[0])!=p[0]||floor(p[1])!=p[1]||p[0]*p[1]*3!=size||fabs(1+p[3])<1e-8||fabs(1-p[3])<1e-8)return fail(env);}
  else if(op==4){if(nb!=3||np!=15||p[0]<1||p[1]<1||p[0]>16384||p[1]>16384||floor(p[0])!=p[0]||floor(p[1])!=p[1]||p[0]*p[1]*3!=size||(len[1]&&len[1]!=size/3)||(len[2]&&len[2]!=(size_t)(p[0]+96)*(size_t)(p[1]+96))||p[2]<0||p[2]>90||p[3]<0||p[3]>90||floor(p[2])!=p[2]||floor(p[3])!=p[3])return fail(env);}
  else if(op==5){if(nb!=3||np!=0||len[1]!=size/3*4||(len[2]&&len[2]!=size))return fail(env);}
  else if(op==6||op==7||op==8){}
  else return fail(env);
  uint8_t *out;napi_value result;if(napi_create_buffer(env,size,(void**)&out,&result)!=napi_ok)return NULL;
  const uint8_t *src=b[0];
  if(op==0){
    int sw=p[0],sh=p[1],w=p[2],h=p[3],mode=p[11];double scale=fmax((double)w/sw,(double)h/sh)*p[4];
    if((fabs(w/2.0+p[7])+fabs(h/2.0+p[8]))/scale+fmax(sw,sh)>=1e9)return fail(env);
    double angle=p[9]*3.141592653589793/180,c=cos(angle)/scale,s=sin(angle)/scale;
    double hx=.5*w/(scale*sw),hy=.5*h/(scale*sh),cx=clamp(p[5],fmin(.5,hx),fmax(.5,1-hx))*sw,cy=clamp(p[6],fmin(.5,hy),fmax(.5,1-hy))*sh;
    if(p[9]==0){
      int *xa=malloc(sizeof(int)*w),*xb=malloc(sizeof(int)*w);double *weights=malloc(sizeof(double)*w);
      if(!xa||!xb||!weights){free(xa);free(xb);free(weights);return fail(env);}
      for(int x=0;x<w;x++){double sx=(x-w/2.0-p[7])/scale+cx,xi=floor(sx);xa[x]=border(xi,sw,mode)*3;xb[x]=border(xi+1,sw,mode)*3;weights[x]=sx-xi;}
      for(int y=0;y<h;y++){
        double sy=(y-h/2.0-p[8])/scale+cy,yi=floor(sy),fy=sy-yi;int ya=border(yi,sh,mode)*sw*3,yb=border(yi+1,sh,mode)*sw*3;
        for(int x=0;x<w;x++){
          double fx=weights[x];int a=ya+xa[x],bb=ya+xb[x],d=yb+xa[x],e=yb+xb[x];
          for(int k=0;k<3;k++){
            if(mode==2)out[((size_t)y*w+x)*3+k]=byte(((ya<0||xa[x]<0?0:src[a+k])*(1-fx)+(ya<0||xb[x]<0?0:src[bb+k])*fx)*(1-fy)+((yb<0||xa[x]<0?0:src[d+k])*(1-fx)+(yb<0||xb[x]<0?0:src[e+k])*fx)*fy);
            else out[((size_t)y*w+x)*3+k]=byte((src[a+k]*(1-fx)+src[bb+k]*fx)*(1-fy)+(src[d+k]*(1-fx)+src[e+k]*fx)*fy);
          }
        }
      }
      free(xa);free(xb);free(weights);return result;
    }
    /* The zero-rotation path uses the same separable coordinates as JS. */
    for(int y=0;y<h;y++){
      double yy=y-h/2.0-p[8],xs=c*(-w/2.0-p[7])+s*yy+cx,ys=-s*(-w/2.0-p[7])+c*yy+cy;
      for(int x=0;x<w;x++,xs+=c,ys-=s){
        double sx=p[9]==0?(x-w/2.0-p[7])/scale+cx:xs,sy=p[9]==0?(y-h/2.0-p[8])/scale+cy:ys;
        double xi=floor(sx),yi=floor(sy),fx=sx-xi,fy=sy-yi;
        int x0=border((int)xi,sw,mode),x1=border((int)xi+1,sw,mode),y0=border((int)yi,sh,mode),y1=border((int)yi+1,sh,mode);
        for(int k=0;k<3;k++){
          double a=x0<0||y0<0?0:src[((size_t)y0*sw+x0)*3+k],bb=x1<0||y0<0?0:src[((size_t)y0*sw+x1)*3+k],d=x0<0||y1<0?0:src[((size_t)y1*sw+x0)*3+k],e=x1<0||y1<0?0:src[((size_t)y1*sw+x1)*3+k];
          out[((size_t)y*w+x)*3+k]=byte((a*(1-fx)+bb*fx)*(1-fy)+(d*(1-fx)+e*fx)*fy);
        }
      }
    }
  }else if(op==1){
    double sat=p[0];for(size_t i=0;i<size;i+=3){double r=b[1][src[i]],g=b[1][256+src[i+1]],bb=b[1][512+src[i+2]],gray=byte(.299*r+.587*g+.114*bb);out[i]=byte(r*sat+gray*(1-sat));out[i+1]=byte(g*sat+gray*(1-sat));out[i+2]=byte(bb*sat+gray*(1-sat));}
  }else if(op==2){
    double amt=p[0],boost=p[1];
    if(printAmount!=amt||printKind!=p[2]){
      for(int value=0;value<256;value++){double r=p[2]?floor(sqrt((255-value)/255.0)*255):255-value;for(int screen=0;screen<256;screen++){double dot=255-byte(4*r-4*screen+128);printTable[value*256+screen]=byte(value*(1-amt)+dot*amt);}}
      printAmount=amt;printKind=p[2];
    }
    for(size_t i=0,px=0;i<size;i+=3,px++){
      out[i]=printTable[src[i]*256+b[1][px]];out[i+1]=printTable[src[i+1]*256+b[2][px]];out[i+2]=printTable[src[i+2]*256+b[3][px]];
      if(boost){double gray=byte(.299*out[i]+.587*out[i+1]+.114*out[i+2]);for(int k=0;k<3;k++)out[i+k]=byte(out[i+k]*(1+boost*amt)-gray*boost*amt);}
    }
  }else if(op==3){
    int w=p[0],h=p[1];memcpy(out,src,size);
    if((fmax(w,h)+fabs(p[2])+fabs(p[4]))/fmin(fabs(1+p[3]),fabs(1-p[3]))>=1e9)return fail(env);
    int *xa=malloc(sizeof(int)*w),*xb=malloc(sizeof(int)*w);double *weights=malloc(sizeof(double)*w);
    if(!xa||!xb||!weights){free(xa);free(xb);free(weights);return fail(env);}
    for(int ch=0;ch<=2;ch+=2){int sign=ch==0?1:-1;double sc=1+sign*p[3];
      for(int x=0;x<w;x++){double sx=(x-w/2.0-sign*p[2])/sc+w/2.0,xi=floor(sx);xa[x]=border(xi,w,0);xb[x]=border(xi+1,w,0);weights[x]=sx-xi;}
      for(int y=0;y<h;y++){double sy=(y-h/2.0-sign*p[4])/sc+h/2.0,yi=floor(sy),fy=sy-yi;int y0=border(yi,h,0),y1=border(yi+1,h,0);
        for(int x=0;x<w;x++){double fx=weights[x];int x0=xa[x],x1=xb[x];
          out[((size_t)y*w+x)*3+ch]=byte((src[((size_t)y0*w+x0)*3+ch]*(1-fx)+src[((size_t)y0*w+x1)*3+ch]*fx)*(1-fy)+(src[((size_t)y1*w+x0)*3+ch]*(1-fx)+src[((size_t)y1*w+x1)*3+ch]*fx)*fy);
        }
      }
    }
    free(xa);free(xb);free(weights);
  }else if(op==4){
    int w=p[0],h=p[1],ox=p[2],oy=p[3],gw=w+96;double amount=p[4],flash=p[5],inv=p[6];
    for(int y=0;y<h;y++)for(int x=0;x<w;x++){
      size_t px=(size_t)y*w+x;double gn=len[2]?(b[2][(size_t)(y+oy)*gw+x+ox]-128)*amount/32:0;
      for(int k=0;k<3;k++){size_t i=px*3+k;double value=byte((len[1]?src[i]*b[1][px]/255.0:src[i])+gn);
        if(flash>p[7]){value=byte(value*(1+p[8]*flash)+p[9]*flash);if(flash>p[10]){double mix=(flash-p[10])/(1-p[10]);value=byte(value*(1-mix)+p[11+k]*mix);}}
        if(inv>p[14])value=byte(value*(1-inv)+(255-value)*inv);
        out[i]=(uint8_t)value;
      }
    }
  }else if(op==5){
    for(size_t i=0,r=0;i<size;i+=3,r+=4){double alpha=b[1][r+3]/255.0*(len[2]?1-b[2][i]/255.0:1);for(int k=0;k<3;k++)out[i+k]=byte(src[i+k]*(1-alpha)+b[1][r+k]*alpha);}
  }else if(op==6){
    for(size_t i=0,r=0;i<len[0];i+=4,r+=3){if(src[i+3]!=255){napi_get_undefined(env,&v);return v;}out[r]=src[i+2];out[r+1]=src[i+1];out[r+2]=src[i];}
  }else if(op==7){
    for(size_t i=0,r=0;i<len[0];i+=3,r+=4){double difference=((double)b[1][i]-src[i]+b[1][i+1]-src[i+1]+b[1][i+2]-src[i+2])/3,alpha=clamp(1-difference/255,0,1);out[r+3]=byte(alpha*255);for(int k=0;k<3;k++)out[r+k]=alpha?byte(src[i+k]/alpha):0;}
  }else if(op==8){
    out[0]=out[1]=out[2]=0;for(size_t i=3;i<len[0];i+=4)if(src[i]){out[0]=1;break;}
  }
  return result;
}
NAPI_MODULE_INIT(){napi_value fn,abi;napi_create_function(env,"run",NAPI_AUTO_LENGTH,run,NULL,&fn);napi_set_named_property(env,exports,"run",fn);napi_create_uint32(env,1,&abi);napi_set_named_property(env,exports,"abi",abi);return exports;}
