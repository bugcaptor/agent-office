// 생성 파일 — 직접 고치지 않는다. scripts/tower-pixel.mjs build 가 assets-src/tower/scenes/spaceship/에서 만든다.
// 풍경 세트 'spaceship': 공용 부품을 같은 이름으로 덮어쓰는 부품과 이 풍경 전용 소품(그림 px).
import type { SceneAtlas } from "./towerArtTypes";

export const FRAMES = {
  "awning": {
    "x": 0,
    "y": 145,
    "w": 54,
    "h": 13
  },
  "baseboard": {
    "x": 185,
    "y": 145,
    "w": 64,
    "h": 8
  },
  "boulder": {
    "x": 320,
    "y": 112,
    "w": 40,
    "h": 22
  },
  "brick": {
    "x": 211,
    "y": 63,
    "w": 32,
    "h": 48
  },
  "bridge_header": {
    "x": 116,
    "y": 112,
    "w": 96,
    "h": 26
  },
  "cargo": {
    "x": 291,
    "y": 112,
    "w": 28,
    "h": 24
  },
  "crystal": {
    "x": 91,
    "y": 112,
    "w": 24,
    "h": 28
  },
  "dish": {
    "x": 162,
    "y": 63,
    "w": 48,
    "h": 48
  },
  "door": {
    "x": 0,
    "y": 0,
    "w": 48,
    "h": 62
  },
  "floor_planks": {
    "x": 55,
    "y": 145,
    "w": 64,
    "h": 12
  },
  "grass": {
    "x": 120,
    "y": 145,
    "w": 64,
    "h": 12
  },
  "guide_light": {
    "x": 384,
    "y": 63,
    "w": 12,
    "h": 40
  },
  "hazard_mat": {
    "x": 250,
    "y": 145,
    "w": 40,
    "h": 6
  },
  "holo_pad": {
    "x": 277,
    "y": 63,
    "w": 32,
    "h": 44
  },
  "hull_plate": {
    "x": 244,
    "y": 63,
    "w": 32,
    "h": 48
  },
  "hydro_pod": {
    "x": 227,
    "y": 0,
    "w": 28,
    "h": 52
  },
  "lamp_off": {
    "x": 33,
    "y": 112,
    "w": 28,
    "h": 28
  },
  "lamp_on": {
    "x": 62,
    "y": 112,
    "w": 28,
    "h": 28
  },
  "nav_console": {
    "x": 343,
    "y": 63,
    "w": 40,
    "h": 40
  },
  "nebula": {
    "x": 49,
    "y": 0,
    "w": 128,
    "h": 56
  },
  "parapet": {
    "x": 361,
    "y": 112,
    "w": 64,
    "h": 16
  },
  "planet": {
    "x": 97,
    "y": 63,
    "w": 64,
    "h": 48
  },
  "shuttle": {
    "x": 0,
    "y": 63,
    "w": 96,
    "h": 48
  },
  "sidewalk": {
    "x": 426,
    "y": 112,
    "w": 64,
    "h": 14
  },
  "skyline": {
    "x": 256,
    "y": 0,
    "w": 256,
    "h": 48
  },
  "soil": {
    "x": 454,
    "y": 63,
    "w": 32,
    "h": 32
  },
  "star_chart": {
    "x": 213,
    "y": 112,
    "w": 44,
    "h": 26
  },
  "status_screen": {
    "x": 258,
    "y": 112,
    "w": 32,
    "h": 24
  },
  "thruster": {
    "x": 310,
    "y": 63,
    "w": 32,
    "h": 44
  },
  "wallpaper": {
    "x": 0,
    "y": 112,
    "w": 32,
    "h": 32
  },
  "window": {
    "x": 397,
    "y": 63,
    "w": 56,
    "h": 36
  },
  "window_arch": {
    "x": 178,
    "y": 0,
    "w": 48,
    "h": 52
  }
} as const;
/** 이 세트에만 있는 부품 이름. */
export type OwnArtName = "boulder" | "bridge_header" | "cargo" | "crystal" | "dish" | "guide_light" | "hazard_mat" | "holo_pad" | "hull_plate" | "hydro_pod" | "nav_console" | "nebula" | "planet" | "shuttle" | "star_chart" | "status_screen" | "thruster";
export const ATLAS: SceneAtlas = { png: "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAgAAAACeCAYAAABEi7LgAAAbUElEQVR42u2dPatlR3aG+3eYRgYFDhqjwdAI0YihowlkaBSaxgghGiEUTDDRYCZQNEEHk01ijHEwiI7EJMYdiokU+AfIoEAIBxMY0Q4c36Eurqvq6vpYVbXqa9fzwqL73nPP3vvss/d+n1q1qureg79662bnuIeQsmZde9w7CKHhD7tv/vPbLYOHGOphviXXn6aZjrwXuXcQQncPnX/+1z9uFTzEkKbx+wYpuf5CMNB6LKPuH+4dhBAAgDB+hetfAwTM+375q98OCe4dhNBrADDq4dMaAADSuOZTxp/rP5eAQC2UUAOAEJoCAKsX/QEAqFerP2SOrtn7v4/BQG02wP79z/7u8c0fPv+2S5htAwAIoSgAmIfEigEAIA3zjxl/7H25fvMUCJSYrQsAJj54+GvVcO8j7h2EUBIA3vnyq7soMernP/5wG7GfJRHaNwCANM1fYoQSAEiBQAkE+ADQE6S5dxBCSQC4//TTu6gx79jPkgjtGwAo0/37j29C/558jZeYfykA5CCgBABefncDACCE5gEAXQDXMf1TYSBm/iXvb32f9HoFABBC0wGAIsD9TT8WJ8FAqOCv9JqpBQD/vZLRAQAAQugyAOA/cACAOaZfAgNXbv3XGF8rAPgQIAUAagAQQlMAQGu6UfvA0Zy+FABoM/1TYKA19a8BAP77c9ctAIAQWgIAWmdGM9uyDxxr2hoz/50KAD1Mv6R7YDcoCLX+a7ejuY1SAPjNyw+TZl7zOgCAfD3826c3JjgTAAAAUGDGPc1SI83fEwZWhQKt1n8PAEhduz4AGPP+4Hnc5GtfBwCQb/x+cGbKzh0AcFEAqDHhGrOcafZXyxBotf61AECaBXABwJr3zz56N2jiLa8DAChl/oDAvPM1/DuQAkDp3Og5ACjd3kgA6GnCORNtCTPbm/vvLCgAANoBwJr3Xz96cGfirsG3vA4AYGQlsY2ZDTofPc7ZNBiTAIB9YLz93kfBCJl2CgBqtjcKAFZseUvMXvrv1SFAY+jfCAAIXb/2uv/7J590DQAA8+9paL3BwsjMLLuq+Zd+xhEw1gwAxpjN2GQTMdMuAYDQNtztjwSA0hb4SHPNmXosRsPAKhCg2frXBABJFoDVANHKLd1RZir5LE/e/8ebmedC4/OMyi4AAArmP6rFXWLypTESAgCAegBgNUC0cpp7hplqAsBI85+ZWegCAKm0fSsAuPsYAQA5828x4RZo0F4FrvT4doaAqwAAqwGiHVLcs4yvFgCueC4AgMXMX2q6q4Q2DMyEgNjsf6tECQAwERDC/MPGBwAoQUAJAKRCCwBi2+uVARhl/ruEVrfGLAgIAUDL8FM/A6C1rRwAsBZA+4Md479u1ADAlYEIAMD8h0KBFAIAAABgtuFh/HsZux+xvyv5bq8OREMA4NGzF28Ytf1dDQCUbG90BoDQgQG6AOq6AAAA3Qc75r92/NM/fHobIQAIgYD7MxmRhmu8FABC0QIA0u2RAQACTisCBAB0H+yY/9rmnwMA1/R9IDjZ+Juu81MBAAjQh4EVIAAAuD4ALDF8CvNXN38JAFjjj3UN+N0Ip0KA+Fo/OQMABFwPAq4EAGb+/u8/fpJc7Kfm9Z0BYJnx05h/tz7/WgBIQQQQAACIMwBAQF8I6AkDVwEA17xTi/1IXvchoBUAZpjqkpOoYP6qAGCm94397P4/BgCx7ZyeCUhe82QA5s3MBwQAADEAcFfySy32U/N6LQCMMtatZlJr+Dynm792BkBaQAgEAACiDEDLXPxAwBwIuBoArLIaYA9zvdSUqg2f8Yrm7/ft7xLHQcDJAFACAcBAn9EB2hBwBQBYbTVATXOtMYwdIWD2qnE7tuxXiOMyAScvB1y6CiDdA3oZgF4QwGqAuqsBrjD+28QKrbNZRYo7VvbvCgD2WjsmGyABAMmEKv7fpwCgZnuzVwOkYLDvjIFaEMBqgDqrAa5qFCs9mK/aL39q63/1663LNSwFgNLIAUBp9AIAIGCNpYa1IIDVAMtWA/TNbJdW4kqttNP6ka/c+j+tawAACECAVrfAiQsGzV5KmImAyiYCuoJJzCrySnVfnAoDVzT/K0MAAJCBgNZCQVYHJANQAwCj1gI4sYXYaswls9adUFhWOpMfEAAALAkAmhmBnSBglMlTA3A2AKxmEKWt9BaTu1o24CTTv/J3CQB0hIEVIWCWyadMn1EA1waAHYwi9VDXPP6VzaOkK+U00185G9DS5RUEAK3wHzgaMQMAdoMASYt+pOnnuleYByBeAxCb57/l9VEAsKNZjDK7VWoEMPV9IUBjCG0UAOzD4tXXr4f/MIm97mcAWrc3GwBaRg1ozhdQYu69CvRa/+2pqy0GFJrnv/V1TQCgldiviJGKfSBAE6xD11QSAGrNOgUAtdtdCQC0IKDHvyun50foSosBufP4xxb7qXm9BgAw+WtNSsN3N7YuQGOEitY9JwKAFvPPAUANBKwGAL1mEhzdFz9qlb6ZALBSrLYWAOnhs4rP+D7nZHM0hrT2uJZEAFBj3j4A1G5nZQDQnERotulfwfxDALBqrLIWACn8c0CA75TwIwsAtaYdAoCW7a0KALtCwJVM/2oAMHItAB6CZ/Q9Y/5EMQC0tNhjAFC73ZUBQHMmQUy/HQDMNbJDhADA3oc9w2YBAIBz+p45V0QRADAMsM+Mgr3+nTHkDgAAAIhr9D0TAAATAU2AglFwcYLx7xwxACiZ4Cdk9s9//OE2AACCIAAAdFkAMNfEjpECgNJ7zo93vvzqNmIAgBDiwQkAoO2v414Fe7YV3Wv7KQDo3QWAEAIAAAC0/XXca9icbUX3HJYHACCEAAAAAFVex1eoARi9T4QQAPAaAGi1NFLFSbVV0wAAQggh1DEDoBEWADSLpQAAhBBCqCMA0AWAEEIIAQAAAEIIIQQAAAAIIYQQAAAAIIQQQgAAAIAQQggBAAAAQgghtDoA9JrtTCsAAIQQQkgJAHafQQ0hhBBCCCGEEEIIoTGa3T22yjGg/VSTad09e5z6jM9+/oubmXGJi4YUPTpJvZYLloQ13xWOAdU/L2d0l9pVKGNTsLtLVvvv05rmfXaUAsDvnn54NgC466/nFvDh1kenAEDvpXxTS/yucgwo/8wcHTkAqAEIrRFjs6MGAI7PAEgBwEIAIIC0Wk07AIB5qPQ2XHcfIQCYdQwntr6lxzCrayYHAM9//CEZOQDYEQTcYx8NACaDYGPrLgApBJANQFotplWvI/c+sENWe7e4UwAw6xhWvY7svCTaIb0mLQA8evZiaIwAALOP3QDAHrMEAFJmXRvvP3j3Lo4AALIBqOb60gbJXvUqdAGsnQEw5+b+009VowRILQC8/d5HahE6Jv9vJADwzpdfJUPaBbBLwV9JF8DLLz67A4CQWfeoE7gsAJANQDMAwL35pYVAAIAOAJgWZOq85VqfPZ5Vra1+d3bT3gBgzkHK/O3//d/NBACtLpve25UAgGv+JQBwxCiA7z9+Uh1kA1AJAEj7NEM3fG01MADQLwPgGrwxGf91+zstEGhpsPhR0x1VAgDW9CXmb3+2f+u/JgEArSJAzee5DwC9uhYlXQAjzf8YAHBBALtD0oeTaYFJIKB2mFLt9QgAyAHAN/QUAEgzCVcBgJz5uy1+/2dzzvzXpfdK6PtMvfckAGAUQOJkvnj4uDmAgDH68++f3khi9WsuBQG5Vn+sIthGSYYBACgHAIn5SyEg9d5eEFBrSjkASBm+pO8/VgsgvZ5r5g8AAOSV/ZcFAC2qpktgrunvBAMxCCg1/hAEAAD9ACDUii8BgNZMwKoAIGn1SzIAoZ9Lu8zsdynNsAEAssp+AIACwe3MfycIiJl/ybjg0hoDAKAcAHIFZ7mY2RXQYkg+AEgq+HMZALffP1YfAACs3QUQyhhs10/bAwIAgTXMfxcIaDV/AKAvAJS2/ntmAUKFpdLlyFtGomgOA9QaBQAA1ANAr8LArcy/BwD4IMCSw/PM/5vPHt3FqtefDwExo4+16ACAcwCgttHSakY+AOQyHaPmAQAA2jIAPUYIbGP+/gO313SjKy0UcXXzdw0/FCtefyYsBEiMPwQALeYPAAAAozMA0igtAnQBgCJAHRAoLQ7cDgCuGqtkCf77v/50I4mYqf/Pf/zytSgx/BUhIHbthSAg91DXaP3Xmm/segIArgsAq60F4B7fq68fvxanA0BNZb8PATUzCS6VXq2ZXnH3sJ9JStnaICA1/Brzt1Fj/CtAQEmx3yjzrzHfWOFiDQQAAH0hQMOIdgAAf8ZDMgDtlf01MwkuYf6mP8m9GGIFMe4NkjPUHSAiZfwvv7t5I7RBQGL2f/r3f3kjTgaAEuOPmf9IAJAMVyyBAABgDwBYuZaJLoC2LgDNOoHp5m9uOm0AyBVnpQAgBwqtr5eYvzQjoG3+1uhzff++UWsBwAoFgVrm7/f7t5p/ifn6nyF1bUohAABYDwBWXxCHIkBmAoyeIDteVwIA0lZ1KwAY8zXLW8YMvuX1nPnXRM1FW2v+KeOuBQBJceDO5q+V+i8BAD/tH7rmQougAAD6ACCFgJaJf1aubQIA9AFAazZAACDwfmPe/gNS6/UeAFADASkASL0vZ+YS868ZGWCODfMvAwDf/GNdSe7x1QCA2Udv03f3sctEQCHDS80JUDv2333O2HVP7M+2yM7+/JuXH96G/fnzf/v+Nkq7L3MrK+YMFQBIA4DE2GtqBnxwAAAmdAFYSNCOERBQ04ffOizw+eO/eeMYRwGAlvmvAgCu+dtrphUA/G66Xq3+naYCHp0BmJWNSX1fuQV+AIA5XQAuOAAAk4r/egDACAjQNHyp+ZswxxM6zpVa/zHjt8MFZwOAb/5aAHDCYkCrAwA1AAAAXQCbAEDJaIVRswlK6wG0DF8yN4A1fxNm3/Z4eoFAS+s/Zf7SB90oAPCBsRYAZg01W3054BoI6GlAI4CsNmsBAAAARwJAT7Bo+U5yINDT8GPmbwHAqhcI1ABAKuXf+pDUKAL0605S5l8KALOiBACsoVtTTwGA+3cAAACwEgBoLf+7NQCUDH0KPThMMYz9m9X6zFZb4TAFAj0MP2X+PgC4IBDrwuid/veN3zd/cx3PBIAQ6PrZIr8+4UqrAaZAIBYjnnezAUAr0wgAjAOAmhn+LjsPQAsAvPziLQBAEQRCMNA66Y9r+p+/9eAuYsenBQG51r9kZb/U9ToDAHwISM3edrXlgGcrNwFZCgC0uvZiAKAx298sALD/7gQA7rHXAEDNDH/brAUgnQlQOnRH2gXQOkRotehh/qUwYKLF/F3D9yN1XBoQIMkA+C3+kPm3TpOqDQBuqy90PBpTAa84DHD2My10rdRGrTGlAMCfilcaswHALajVuJ9CXWXa27XH3LocsMT8S+cHWJqWYxFamtKGFABS29gxRq0kaFvn0qmDa1r7JQCQqgdozQKkImam/vC4Hgs5rbYY0IrDAEMy90nNa7P73nsAwK4ZgN5F1NoxowiwZH6Aezuo5EElBQDS/vXyzbt0LQETI8xfqxYg1dp3zT0GANrnn+WA98gAtGZH7HvJALw1JMs0Ios1YxRAKhsAAGD+VQCQKtqrXWSoJCT7aLneJK0g/9wDAOsDQKilr9n6JwMAAKwGAGQAJg4D7Gn8M8w/BAA+CIRa8TXLDreExjUXM/3U5CYAABmAkPGWtrR7A8AOGYBd0vwtc7YAAEotstBDWjqMpfd0mNrrbc8y/lQ3QC5SKf4VDF/yACp94AIAZABK5jBJDTk9MQOw8iJHvRZJQo0AkIpZ82FrGP4qxh8qCJREqsugpvJ/h5YfAEAGYMUugF3mARiZqfUXMVp9wjYAYHEI0DD7HS4SieHnJvmRTvwDAAAAGgDgtvi1W/+rdwGsMBOgdK4Dzed+Luxw6lH7AwAa07Fa9Nqzf37UPP4rQEDtDH9XMf9VAaDGcMgAXLcLYDYAxOZICBU0n1ADgDrfiKGlKXuTpWQFrKtR4OnmvyoAaBer7gAAsx/UK3cBzASA1EyItIzRMADoCQGpC/jKAJCCgBPMny6A+QBgDTs3539plILA7C6AVVu2uewrAICGAUAPCJCMZz2FdqXmf7XrjS6AOQAwYnrv0jT3rC6AGaudShtA9I2jZQBAm5Y1jgcBAHQBlAHAyOFiNcNBR3cBrJgBoH8cLQkAJx8PogvgCl0AI1u8pQAwcypghAAAAAApf4e5xT9iiwFptXToAngTAFaaenuVIkCEjn9I+4Y7I8W02vGgthb+7AlB6AL4ZMqY8ZIaAMaNI7TwQ3rUDbXa8aD2DM6sCVRqAODEUQCzx20zbhyhxR/SIwFg1VX90P4AMGKVNHcfIQCYdQwIIQQAoGMBYMT01u4+QgAw6xgQQqgqBXfy8aD673GFvl26AAAAhBAAgBb7Hkf07Y5asCQWqxwDQgghhBBCaFW9+t//u5kVJm1Ye9x2nPTIczVjn7N11c/c83PtuPrZicdweoaL65MVCm8BYNR0nW7YvkoAIH7TAwD7AsDoOd9b5zuYeczuMaw0dXCLSWtue8bzeaXgHHwLAJwEAOYB8vK7myVaKQBAPQDMKsarGe1gCylHt2z8Y7DPBnv+tCDD3VZtkWeqZfryi89eC00QmAmImt9B7f4l58C9bmoi9X7JOei9/yEAYA+kp+kDAADASQCwakoxBQBvv/fRkNgJAGIm7//OxO+efngXGvfwbEicvX8g6LfjMgB2co9eYbcPAOQB4IOHv54OAQBAOwDcf/rpbeSWtbV/1ztKASC3vd4A0Ao7rQAQM/qc+bsQ0NJFMHtkxwojS1bPpvUOugAOAQDzcPjD599WA8DpxTKrFCy5ACBd+GdUlACAb/K+4btw4xv88x9/iEYpALz6+vFduJ8l9/tWAGg1/1jstIwwRYAUAQIAGwHA6gUttTfBDp/rSgAQat2HfmezFz0zADXmPxIASsy/FAJCn8v/zFd+/danKrYZe46M+kya+wcADgWAEASkHhy5am7zfWv0S9Vs56eCqbpwU7q9j7VmO7UAYMzTfN8rAYDb8jct9lj637b8a7oDSgGg1PztZ60FgJ7m/+znvygCgFPN3weAkvea8+tnnkL3Y69j19w/AAAAiAoEc/PiaxX1SLYTol9r5i8ePi4KHwL8grYVPnMpAFjTdH+WGHgrLEgBINQN4P7eb/n7ABCqc6gFgBrzbwGAXql/FwCkEHCy+YcAQLoNc2796y8Ek70+g+b+AYCLAoBv7sb8fQBwIUACAKsU77hpe2v+xsy///jJbfgmby/+HAj4213p80oAwNxzMbP3oSAFD7WwUAMA/v/dln+qe2C3IsDYsL4e5l8DAKeZv2391mwrdj2M+iya+wcALggAvpnnAEBSH7Ba8YqbHncBIGb+OQiwAOB3K1ytCFAKAam/i71W0gUQS/trjAhYbRhgifFrmL8UAiiA4xwAABcGAN/gWwBglYeH2x3hA0DM+G9e/fE2UiDgAoCfdl/lxtQqAnRb7+b7lhp9Dgw0MgCS12LDHVcEAIn5v//g3bvQMn8JALTMsBiC8ZIw52r2/hkK+QkAcDUACJl5DgD816QAMCsV7kJADABCrf9UFsACgGv+K3xObQAwZpoyfR8KrOFLMgejAGCnDIC09W8Mu6b1HzN/CQTU1qy4RWiSWhnt+hmt/bvP3lMDALg4AMRMPveaJH1obqJHz14MidjDNQUANTUAoX3M/pzaACD5OxcCzL08sggwN0dADwAo7XqSAMDIPv/RAOAWn80AAI39m3PgZl9ODADgcACwv68FgFHTu+aMMZUFCP0/ZP5anzM0eY1vZnbSmtLP2QIAIfP/8++f3oYGOJQOA0zVBNjzE6oBSI0AaAEASWamBwDUmL8UAMxDPnY9tWSo/HUXRmfINPZ/D92bDgA1ixsAAGnzTxl9TwDITUmbemi3AEAOAiQt/xrQiX0OCQDUgk4PAPjms0fJDIAUArQnAqpp/bcAgKTluQoAuK24lPmnAIACODQdAMzflQQAoAMA9t8rZABqISBn/iUAEPu/ZA793gBg9mHunVzfv3RbLaMASqcCHrUYkD1227dsTd8Cay8AaG352/qBmPnnIAAhugASNNzzHGnvczYA5OZo7w0AJRAgMf/Q55SYfuz/IzMALmDkWvYlr6eyAbstBtQzAzDC/HOpfwAAAQCd0l4aRq+9TykAuK9fKQPgQ0AIBNyZ/6Tb2gkAzHcoLfQrNf3cZEA7LwesXQSYA4CR5g8AIADgnu6CNiUGMmqfNQAQqw/oVQMwAgBc6IrN+1+ynZWKHUctBiSt/C8BgJExexhgCgBGmz8AgI4HgNoJIySLtKTMY+Q+ZwDACuPjS7IvNe+/0jwAsxYDmj2F8ioAMMP8gQB0NADUjhUtGZcaeljP2OdIADihcveKMwHOBIDUuGw/bP1I6DXJdmYDAJXvCACYDAAjWiCxyWNGtxJHAkCt7EP98td/h/W2fQBYMVbNAKycpUIIAOgAAL1b4bElW1PV8JoRAo/VAeCUlkiPz+kCwMqxUkt4xjHw9EcAwCIA0Jv+/Zve/lwyKU5NxKatXR0AUBsA7LLICNcPQgDAMjUAM/prZ+wTALh+VoGZ1hBCAECHmQB3NwgAACGE0DIAIJnDv9X0AQD9FiJXMUIIoeYMgDHlnhBgt38yACCEEELLAQBdAAghhNAhAKA9C17J5Bx8AwghhNAEzR6LzDeAEEIIIYQQQgiN0G5jlksq42fUNqwUXN3XvsZXnmWPkSwIbfJwvJrx2QfKrNoG7YVMdq2vyK2IOMoAZn4PK4Q932bNg9eWEv76pyj9fct7/d8DAAhNfEiHHhq1xYE179Pel32gzJ5nffb+Z5qvnewoNA2yXYLVXUq157HsMi1vr7DnXcv8NbdhVyfkSYzQJADQNLCa92nvKwQA/t+e8HPs+3bN16xP3uMB7AJAbO310Frq0mMpgZjSxZtiy93u+n4fALSMW2tbAABCEwHgai0e+0Ch5Rc2fx8ASiEgZ7ruVMfudMVaAFAKMaULOPnncff3uwCgaf5aEAAAIDQRAK5a+BR7YJ0S/vfrGq5vvNZEJeGn7UNhzd8CQGz/NceRgpjQdQAIUgSIEIoAQKjAJ0X5La/32m6oReH/bS51mjPU3d5vzkHKdH3jzf1t6L2l7+l1HLH3za4FWSF4yiGEogAwyvxHvR4DgFzqNGfAu73fnAPfWN2fT3iNTNBjAAAhJAOA3uY8Yj+7jH0ekVYNGeX7D96NmujV/oY7HCGEEgDAREDXnQjImOLJwR2OEEIZCCitNF413IIiJoD5CQBsC1kSV/pb7m6EEDokE+B+Joq/yABwZyOEEEIIIYTQ/+sv0ZMYbOyYX2AAAAAASUVORK5CYII=", frames: FRAMES };
